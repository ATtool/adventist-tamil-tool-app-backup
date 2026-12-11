import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import * as Notifications from 'expo-notifications';
import { isRunningInExpoGo } from 'expo';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { getNativeDownloader, isNativeDownloaderAvailable } from '../../modules/native-downloader';
import {
  DEFAULT_DOWNLOAD_HEADERS,
  computePackageProgress,
  promotePartFile,
  resolveGoogleDriveUrl,
  verifyDownloadedFile,
} from '../utils/downloadHelper';

const DownloadContext = createContext(null);

const PERSISTED_JOBS_KEY = '@persistent_download_jobs_v1';
const KEEP_AWAKE_TAG = 'app-background-downloads';
const POLL_INTERVAL_MS = 650;
const MAX_CONCURRENT_DOWNLOADS = 2;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function notifyDownloadDone(title, screenName) {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') return;

    if (Platform.OS === 'android' && !isRunningInExpoGo()) {
      try {
        await Notifications.setNotificationChannelAsync('downloads', {
          name: 'Offline Downloads',
          importance: Notifications.AndroidImportance.HIGH,
        });
      } catch (e) {}
    }

    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Download Complete',
        body: `${title} is ready for offline use. Tap to open.`,
        data: screenName ? { screen: screenName } : {},
        sound: true,
      },
      trigger: null,
    });
  } catch (e) {}
}

export function DownloadProvider({ children }) {
  const [tasks, setTasks] = useState({});

  const activeJobsRef = useRef({});
  const queueRef = useRef([]);
  const lastConfigsRef = useRef({});
  const drainQueueRef = useRef(() => {});
  const cancelFlagsRef = useRef({});
  const activeResumablesRef = useRef({});
  const jsKeepAwakeCountRef = useRef(0);
  const appStateRef = useRef(AppState.currentState);
  const isMountedRef = useRef(true);

  const updateTaskUI = useCallback((taskId, patch) => {
    if (!isMountedRef.current) return;
    setTasks((prev) => ({
      ...prev,
      [taskId]: {
        ...(prev[taskId] || { id: taskId }),
        ...patch,
      },
    }));
  }, []);

  const persistJob = useCallback(async (job) => {
    try {
      const raw = await AsyncStorage.getItem(PERSISTED_JOBS_KEY);
      const map = raw ? JSON.parse(raw) : {};
      map[job.id] = {
        id: job.id,
        title: job.title,
        screenName: job.screenName || null,
        steps: job.steps,
        stepIndex: job.stepIndex || 0,
        nativeDownloadId: job.nativeDownloadId || null,
        resumeData: job.resumeData || null,
      };
      await AsyncStorage.setItem(PERSISTED_JOBS_KEY, JSON.stringify(map));
    } catch (e) {}
  }, []);

  const removePersistedJob = useCallback(async (taskId) => {
    try {
      const raw = await AsyncStorage.getItem(PERSISTED_JOBS_KEY);
      if (!raw) return;
      const map = JSON.parse(raw);
      delete map[taskId];
      await AsyncStorage.setItem(PERSISTED_JOBS_KEY, JSON.stringify(map));
    } catch (e) {}
  }, []);

  const acquireKeepAwake = useCallback(() => {
    jsKeepAwakeCountRef.current += 1;
    if (jsKeepAwakeCountRef.current === 1) {
      activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    }
  }, []);

  const releaseKeepAwake = useCallback(() => {
    jsKeepAwakeCountRef.current = Math.max(0, jsKeepAwakeCountRef.current - 1);
    if (jsKeepAwakeCountRef.current === 0) {
      try {
        deactivateKeepAwake(KEEP_AWAKE_TAG);
      } catch (e) {}
    }
  }, []);

  const runNativeStep = useCallback(
    async (job, stepIndex, weights) => {
      const nativeMod = getNativeDownloader();
      if (!nativeMod) throw new Error('NativeDownloader unavailable');

      const step = job.steps[stepIndex];
      const partUri = `${step.destUri}.part`;
      const resolvedUrl = resolveGoogleDriveUrl(step.url);

      if (step.dirUri) {
        const dirInfo = await FileSystem.getInfoAsync(step.dirUri);
        if (!dirInfo.exists) {
          await FileSystem.makeDirectoryAsync(step.dirUri, { intermediates: true });
        }
      }

      let downloadId = job.nativeDownloadId;
      if (!downloadId) {
        const tempName = `${job.id}_${stepIndex}_${Date.now()}.part`;
        downloadId = await nativeMod.enqueue(
          resolvedUrl,
          tempName,
          job.title,
          step.label || 'Downloading for offline use...',
          step.headers || DEFAULT_DOWNLOAD_HEADERS
        );
        job.nativeDownloadId = downloadId;
        await persistJob(job);
      }

      while (!cancelFlagsRef.current[job.id]) {
        const statusRes = await nativeMod.getStatus(downloadId);
        const st = statusRes?.status || 'unknown';

        if (st === 'successful') {
          const localUri = statusRes?.localUri;
          if (!localUri) {
            throw new Error('Download finished but file path is missing.');
          }
          updateTaskUI(job.id, {
            status: 'verifying',
            statusText:
              job.steps.length > 1
                ? `${step.label || 'Verifying'}...`
                : 'Verifying file integrity...',
            progress: computePackageProgress(stepIndex, 1, weights),
          });

          await FileSystem.deleteAsync(partUri, { idempotent: true }).catch(() => {});
          await FileSystem.copyAsync({ from: localUri, to: partUri });
          await promotePartFile(partUri, step.destUri, {
            fileType: step.fileType,
            minBytes: step.minBytes,
          });
          await nativeMod.remove(downloadId).catch(() => {});
          job.nativeDownloadId = null;
          return;
        }

        if (st === 'failed' || st === 'unknown') {
          await nativeMod.remove(downloadId).catch(() => {});
          await FileSystem.deleteAsync(partUri, { idempotent: true }).catch(() => {});
          job.nativeDownloadId = null;
          throw new Error(
            st === 'failed'
              ? `Download interrupted (code ${statusRes?.reason ?? 'network'}).`
              : 'Download could not be tracked.'
          );
        }

        const total = Number(statusRes?.totalBytes) || 0;
        const written = Number(statusRes?.bytesDownloaded) || 0;
        const stepProg = total > 0 ? Math.min(1, written / total) : 0;
        updateTaskUI(job.id, {
          status: 'downloading',
          progress: computePackageProgress(stepIndex, stepProg, weights),
          statusText:
            st === 'paused'
              ? `${step.label || 'Waiting for network'} (Paused)...`
              : step.label || 'Downloading...',
        });

        await sleep(POLL_INTERVAL_MS);
      }

      await nativeMod.remove(downloadId).catch(() => {});
      await FileSystem.deleteAsync(partUri, { idempotent: true }).catch(() => {});
      job.nativeDownloadId = null;
      throw new Error('CANCELLED');
    },
    [persistJob, updateTaskUI]
  );

  const runJsStep = useCallback(
    async (job, stepIndex, weights) => {
      const step = job.steps[stepIndex];
      const partUri = `${step.destUri}.part`;
      const resolvedUrl = resolveGoogleDriveUrl(step.url);

      if (step.dirUri) {
        const dirInfo = await FileSystem.getInfoAsync(step.dirUri);
        if (!dirInfo.exists) {
          await FileSystem.makeDirectoryAsync(step.dirUri, { intermediates: true });
        }
      }

      acquireKeepAwake();
      let lastSavedBucket = -1;
      let resumeData = job.resumeData || undefined;
      let resumable = null;

      try {
        // Loop allows seamless auto-resume if Android pauses the JS transfer on app switch.
        for (let attempt = 0; attempt < 8; attempt++) {
          if (cancelFlagsRef.current[job.id]) {
            throw new Error('CANCELLED');
          }

          resumable = FileSystem.createDownloadResumable(
            resolvedUrl,
            partUri,
            { headers: step.headers || DEFAULT_DOWNLOAD_HEADERS },
            (p) => {
              if (cancelFlagsRef.current[job.id]) return;
              const total = Number(p.totalBytesExpectedToWrite) || 0;
              const written = Number(p.totalBytesWritten) || 0;
              const stepProg = total > 0 ? Math.min(1, written / total) : 0;
              updateTaskUI(job.id, {
                status: 'downloading',
                progress: computePackageProgress(stepIndex, stepProg, weights),
                statusText: step.label || 'Downloading...',
              });

              const bucket = Math.floor(stepProg * 20); // persist every 5%
              if (bucket > lastSavedBucket && resumable) {
                lastSavedBucket = bucket;
                try {
                  const snap = resumable.savable();
                  job.resumeData = snap?.resumeData || null;
                  persistJob(job);
                } catch (e) {}
              }
            },
            resumeData
          );

          activeResumablesRef.current[job.id] = resumable;

          try {
            const result =
              attempt === 0 && !resumeData
                ? await resumable.downloadAsync()
                : await resumable.resumeAsync();

            if (cancelFlagsRef.current[job.id]) {
              throw new Error('CANCELLED');
            }
            if (!result || !result.uri) {
              throw new Error('Download returned no file.');
            }
            if (typeof result.status === 'number' && (result.status < 200 || result.status >= 300)) {
              throw new Error(`Server returned HTTP ${result.status}`);
            }

            updateTaskUI(job.id, {
              status: 'verifying',
              statusText: 'Verifying file integrity...',
              progress: computePackageProgress(stepIndex, 1, weights),
            });

            await promotePartFile(partUri, step.destUri, {
              fileType: step.fileType,
              minBytes: step.minBytes,
            });
            job.resumeData = null;
            return;
          } catch (err) {
            if (cancelFlagsRef.current[job.id] || err?.message === 'CANCELLED') {
              throw new Error('CANCELLED');
            }

            // If we were backgrounded or hit a transient drop, snapshot progress and wait until active.
            try {
              const snap = resumable?.savable();
              if (snap?.resumeData) {
                resumeData = snap.resumeData;
                job.resumeData = resumeData;
                await persistJob(job);
              }
            } catch (e) {}

            if (attempt >= 7) throw err;

            updateTaskUI(job.id, {
              status: 'downloading',
              statusText: 'Paused — resuming automatically...',
            });

            while (appStateRef.current !== 'active' && !cancelFlagsRef.current[job.id]) {
              await sleep(600);
            }
            await sleep(1200);
          }
        }
      } finally {
        delete activeResumablesRef.current[job.id];
        releaseKeepAwake();
      }
    },
    [acquireKeepAwake, persistJob, releaseKeepAwake, updateTaskUI]
  );

  const executeJob = useCallback(
    async (job, { isRecovery = false, onBeforeStart, onComplete } = {}) => {
      if (activeJobsRef.current[job.id]) return;
      activeJobsRef.current[job.id] = job;
      cancelFlagsRef.current[job.id] = false;

      const weights = job.steps.map((s) => Number(s.weight) || 1);
      const useNative = isNativeDownloaderAvailable();

      updateTaskUI(job.id, {
        status: 'downloading',
        progress: computePackageProgress(job.stepIndex || 0, 0, weights),
        statusText: job.steps[job.stepIndex || 0]?.label || 'Starting download...',
        error: null,
      });

      try {
        if (!isRecovery && typeof onBeforeStart === 'function') {
          await onBeforeStart();
        }

        for (let i = job.stepIndex || 0; i < job.steps.length; i++) {
          if (cancelFlagsRef.current[job.id]) throw new Error('CANCELLED');

          job.stepIndex = i;
          await persistJob(job);

          const step = job.steps[i];

          // When recovering or resuming a multi-file package, skip already-verified steps.
          if (isRecovery || i > 0) {
            try {
              await verifyDownloadedFile(step.destUri, {
                fileType: step.fileType,
                minBytes: step.minBytes,
              });
              job.nativeDownloadId = null;
              job.resumeData = null;
              continue;
            } catch (e) {}
          }

          if (useNative) {
            await runNativeStep(job, i, weights);
          } else {
            await runJsStep(job, i, weights);
          }
        }

        await removePersistedJob(job.id);
        delete activeJobsRef.current[job.id];

        updateTaskUI(job.id, {
          status: 'completed',
          progress: 1,
          statusText: 'Complete!',
          error: null,
          completedAt: Date.now(),
        });

        await notifyDownloadDone(job.title, job.screenName);
        if (typeof onComplete === 'function') {
          try {
            await onComplete();
          } catch (e) {}
        }
      } catch (err) {
        const isCancelled = cancelFlagsRef.current[job.id] || err?.message === 'CANCELLED';
        const currentStep = job.steps[job.stepIndex || 0];
        if (currentStep?.destUri) {
          await FileSystem.deleteAsync(`${currentStep.destUri}.part`, { idempotent: true }).catch(() => {});
        }
        await removePersistedJob(job.id);
        delete activeJobsRef.current[job.id];
        delete cancelFlagsRef.current[job.id];

        if (isCancelled) {
          updateTaskUI(job.id, {
            status: 'cancelled',
            progress: 0,
            statusText: '',
            error: null,
          });
        } else {
          updateTaskUI(job.id, {
            status: 'error',
            progress: 0,
            statusText: '',
            error: err?.message || 'Download failed. Please check your internet connection.',
          });
        }
      } finally {
        drainQueueRef.current();
      }
    },
    [persistJob, removePersistedJob, runJsStep, runNativeStep, updateTaskUI]
  );

  const drainQueue = useCallback(() => {
    while (
      Object.keys(activeJobsRef.current).length < MAX_CONCURRENT_DOWNLOADS &&
      queueRef.current.length > 0
    ) {
      const next = queueRef.current.shift();
      if (!next?.job || activeJobsRef.current[next.job.id]) continue;
      executeJob(next.job, {
        isRecovery: Boolean(next.isRecovery),
        onBeforeStart: next.onBeforeStart,
        onComplete: next.onComplete,
      });
    }
  }, [executeJob]);

  drainQueueRef.current = drainQueue;

  // Restore any interrupted or background-completed native downloads on app launch.
  useEffect(() => {
    isMountedRef.current = true;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(PERSISTED_JOBS_KEY);
        if (!raw) return;
        const map = JSON.parse(raw);
        const jobs = Object.values(map || {}).filter(
          (job) => job?.id && Array.isArray(job.steps) && job.steps.length > 0
        );
        // Prioritize jobs that already have an active native DownloadManager ID.
        jobs.sort((a, b) => Number(Boolean(b.nativeDownloadId)) - Number(Boolean(a.nativeDownloadId)));
        for (const job of jobs) {
          if (activeJobsRef.current[job.id] || queueRef.current.some((q) => q.job.id === job.id)) {
            continue;
          }
          lastConfigsRef.current[job.id] = {
            id: job.id,
            title: job.title,
            screenName: job.screenName || null,
            steps: job.steps,
          };
          updateTaskUI(job.id, {
            title: job.title || 'Download',
            screenName: job.screenName || null,
            status: 'queued',
            progress: 0,
            statusText: 'Resuming...',
            error: null,
          });
          queueRef.current.push({ job, isRecovery: true });
        }
        drainQueue();
      } catch (e) {}
    })();

    const sub = AppState.addEventListener('change', async (nextState) => {
      const prev = appStateRef.current;
      appStateRef.current = nextState;
      if (prev === 'active' && nextState !== 'active') {
        for (const [taskId, resumable] of Object.entries(activeResumablesRef.current)) {
          try {
            const snap = await resumable.pauseAsync();
            const job = activeJobsRef.current[taskId];
            if (job && snap?.resumeData) {
              job.resumeData = snap.resumeData;
              await persistJob(job);
            }
          } catch (e) {}
        }
      }
    });

    return () => {
      isMountedRef.current = false;
      sub.remove();
      try {
        deactivateKeepAwake(KEEP_AWAKE_TAG);
      } catch (e) {}
    };
  }, [drainQueue, persistJob, updateTaskUI]);

  const startDownload = useCallback(
    async ({ id, title, screenName, steps, onBeforeStart, onComplete }) => {
      if (!id || !Array.isArray(steps) || steps.length === 0) return;
      if (activeJobsRef.current[id] || queueRef.current.some((q) => q.job.id === id)) return;

      lastConfigsRef.current[id] = { id, title, screenName, steps, onBeforeStart, onComplete };

      const job = {
        id,
        title: title || 'Download',
        screenName: screenName || null,
        steps,
        stepIndex: 0,
        nativeDownloadId: null,
        resumeData: null,
      };

      await persistJob(job);
      updateTaskUI(id, {
        title: job.title,
        screenName: job.screenName,
        status: 'queued',
        progress: 0,
        statusText: 'Queued...',
        error: null,
      });

      queueRef.current.push({ job, isRecovery: false, onBeforeStart, onComplete });
      drainQueue();
    },
    [drainQueue, persistJob, updateTaskUI]
  );

  const retryDownload = useCallback(
    async (taskId) => {
      const cfg = lastConfigsRef.current[taskId];
      if (!cfg) return false;
      await startDownload(cfg);
      return true;
    },
    [startDownload]
  );

  const cancelDownload = useCallback(
    async (taskId) => {
      const queuedIdx = queueRef.current.findIndex((q) => q.job.id === taskId);
      if (queuedIdx !== -1) {
        queueRef.current.splice(queuedIdx, 1);
      }

      cancelFlagsRef.current[taskId] = true;
      const job = activeJobsRef.current[taskId];
      if (job?.nativeDownloadId) {
        const nativeMod = getNativeDownloader();
        await nativeMod?.remove(job.nativeDownloadId).catch(() => {});
      }
      const resumable = activeResumablesRef.current[taskId];
      if (resumable) {
        await resumable.pauseAsync().catch(() => {});
      }
      const step = job?.steps?.[job?.stepIndex || 0];
      if (step?.destUri) {
        await FileSystem.deleteAsync(`${step.destUri}.part`, { idempotent: true }).catch(() => {});
      }
      await removePersistedJob(taskId);
      delete activeJobsRef.current[taskId];
      updateTaskUI(taskId, {
        status: 'cancelled',
        progress: 0,
        statusText: '',
        error: null,
      });
      drainQueue();
    },
    [drainQueue, removePersistedJob, updateTaskUI]
  );

  const clearTaskError = useCallback(
    (taskId) => {
      updateTaskUI(taskId, { error: null, status: 'idle', statusText: '' });
    },
    [updateTaskUI]
  );

  const dismissTask = useCallback((taskId) => {
    if (!isMountedRef.current) return;
    setTasks((prev) => {
      if (!prev[taskId]) return prev;
      const next = { ...prev };
      delete next[taskId];
      return next;
    });
  }, []);

  const clearFinishedTasks = useCallback(() => {
    if (!isMountedRef.current) return;
    setTasks((prev) => {
      const next = {};
      for (const [k, t] of Object.entries(prev)) {
        if (t?.status === 'queued' || t?.status === 'downloading' || t?.status === 'verifying') {
          next[k] = t;
        }
      }
      return next;
    });
  }, []);

  return (
    <DownloadContext.Provider
      value={{
        tasks,
        startDownload,
        retryDownload,
        cancelDownload,
        clearTaskError,
        dismissTask,
        clearFinishedTasks,
        canRetryTask: (taskId) => Boolean(lastConfigsRef.current[taskId]),
        maxConcurrent: MAX_CONCURRENT_DOWNLOADS,
        isNativeBackgroundSupported: isNativeDownloaderAvailable(),
      }}
    >
      {children}
    </DownloadContext.Provider>
  );
}

export const useDownloads = () => useContext(DownloadContext);
