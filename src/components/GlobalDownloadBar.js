import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Modal,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useSettings } from '../context/SettingsContext';
import { useDownloads } from '../context/DownloadContext';
import { summarizeDownloadTasks } from '../utils/downloadHelper';
import { navigateToAppScreen } from '../utils/navigationHelper';
import MixedText from './MixedText.js';

const { width } = Dimensions.get('window');

const SCREEN_LABELS = {
  Bible: 'Bible',
  Dictionary: 'Dictionary',
  Concordance: 'Concordance',
  StudyExplanations: 'Verse Explanations',
  EGWBooksList: 'EGW Books',
};

export default function GlobalDownloadBar() {
  const insets = useSafeAreaInsets();
  const { colors, isDark, typography } = useSettings();
  const {
    tasks,
    cancelDownload,
    retryDownload,
    dismissTask,
    clearFinishedTasks,
    canRetryTask,
  } = useDownloads();

  const [drawerOpen, setDrawerOpen] = useState(false);

  const summary = useMemo(() => summarizeDownloadTasks(tasks), [tasks]);
  const { active, queued, failed, completed, visible, totalPending, overallProgress, hasPending } =
    summary;

  if (visible.length === 0) {
    return null;
  }

  const hasFinished = failed.length > 0 || completed.length > 0;
  const pct = Math.round(overallProgress * 100);

  let pillTitle = '';
  let pillAccent = colors.primary;
  if (hasPending) {
    pillTitle =
      queued.length > 0
        ? `Downloading ${active.length} • ${queued.length} queued (${pct}%)`
        : `Downloading ${active.length} • ${pct}%`;
  } else if (failed.length > 0) {
    pillTitle = `${failed.length} download failed`;
    pillAccent = '#FF9500';
  } else {
    pillTitle = `${completed.length} download${completed.length > 1 ? 's' : ''} ready`;
    pillAccent = '#30D158';
  }

  const handleOpenScreen = async (task) => {
    setDrawerOpen(false);
    if (task.screenName) {
      await navigateToAppScreen(task.screenName);
    }
    dismissTask(task.id);
  };

  return (
    <>
      <View
        pointerEvents="box-none"
        style={[
          styles.floatingWrap,
          { bottom: Math.max(insets.bottom, 8) + 76, left: 14, maxWidth: width - 104 },
        ]}
      >
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => setDrawerOpen(true)}
          style={[
            styles.miniPill,
            {
              backgroundColor: isDark ? '#121824' : '#FFFFFF',
              borderColor: pillAccent + '60',
            },
          ]}
        >
          <View style={styles.pillRow}>
            {hasPending ? (
              <ActivityIndicator size="small" color={pillAccent} style={{ marginRight: 8 }} />
            ) : (
              <Ionicons
                name={failed.length > 0 ? 'alert-circle' : 'checkmark-circle'}
                size={18}
                color={pillAccent}
                style={{ marginRight: 7 }}
              />
            )}
            <MixedText
              numberOfLines={1}
              style={{
                color: colors.text,
                fontSize: typography.caption.fontSize,
                fontWeight: '700',
                flexShrink: 1,
              }}
            >
              {pillTitle}
            </MixedText>
            <Ionicons name="chevron-up" size={16} color={colors.subtext} style={{ marginLeft: 6 }} />
          </View>

          {hasPending && (
            <View style={[styles.miniTrack, { backgroundColor: colors.border }]}>
              <View
                style={[
                  styles.miniFill,
                  { backgroundColor: pillAccent, width: `${Math.max(pct, 4)}%` },
                ]}
              />
            </View>
          )}
        </TouchableOpacity>
      </View>

      <Modal
        visible={drawerOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setDrawerOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setDrawerOpen(false)}
          />
          <View
            style={[
              styles.drawerSheet,
              {
                backgroundColor: colors.background,
                borderColor: colors.border,
                paddingBottom: Math.max(insets.bottom, 16) + 8,
              },
            ]}
          >
            <View style={[styles.drawerHeader, { borderBottomColor: colors.border }]}>
              <View style={{ flex: 1 }}>
                <MixedText
                  style={{ color: colors.text, fontSize: typography.h2.fontSize, fontWeight: '800' }}
                >
                  Downloads Manager
                </MixedText>
                <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize }}>
                  {totalPending > 0
                    ? `${active.length} active • ${queued.length} queued (max 2 at once)`
                    : 'All downloads finished'}
                </MixedText>
              </View>

              {hasFinished && (
                <TouchableOpacity
                  onPress={clearFinishedTasks}
                  style={[styles.clearBtn, { borderColor: colors.border }]}
                >
                  <MixedText
                    style={{
                      color: colors.primary,
                      fontSize: typography.caption.fontSize,
                      fontWeight: '700',
                    }}
                  >
                    Clear Done
                  </MixedText>
                </TouchableOpacity>
              )}

              <TouchableOpacity onPress={() => setDrawerOpen(false)} style={{ padding: 4 }}>
                <Ionicons name="close-circle" size={28} color={colors.subtext} />
              </TouchableOpacity>
            </View>

            <ScrollView
              contentContainerStyle={{ padding: 16, paddingBottom: 24 }}
              showsVerticalScrollIndicator={false}
            >
              {visible.map((task) => {
                const taskPct = Math.round((Number(task.progress) || 0) * 100);
                const isRunning = task.status === 'downloading' || task.status === 'verifying';
                const isQueued = task.status === 'queued';
                const isDone = task.status === 'completed';
                const isFailed = task.status === 'error';
                const sourceLabel = SCREEN_LABELS[task.screenName] || 'App Resource';

                return (
                  <View
                    key={task.id}
                    style={[
                      styles.taskCard,
                      { backgroundColor: colors.card, borderColor: colors.border },
                    ]}
                  >
                    <TouchableOpacity
                      disabled={!isDone}
                      onPress={() => handleOpenScreen(task)}
                      style={{ flex: 1, paddingRight: 10 }}
                      activeOpacity={0.75}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
                        <MixedText
                          numberOfLines={1}
                          style={{
                            color: colors.text,
                            fontSize: typography.body.fontSize,
                            fontWeight: '700',
                            flexShrink: 1,
                          }}
                        >
                          {task.title || 'Download'}
                        </MixedText>
                      </View>

                      <MixedText
                        style={{
                          color: isFailed
                            ? '#FF3B30'
                            : isDone
                              ? '#30D158'
                              : isQueued
                                ? colors.subtext
                                : colors.primary,
                          fontSize: typography.caption.fontSize,
                          fontWeight: '600',
                        }}
                      >
                        {isRunning
                          ? `${sourceLabel} • ${task.statusText || 'Downloading...'} (${taskPct}%)`
                          : isQueued
                            ? `${sourceLabel} • Queued — waiting for free slot`
                            : isDone
                              ? `${sourceLabel} • Ready — Tap to open`
                              : `${sourceLabel} • ${task.error || 'Download failed'}`}
                      </MixedText>

                      {isRunning && (
                        <View style={[styles.cardTrack, { backgroundColor: colors.border }]}>
                          <View
                            style={[
                              styles.cardFill,
                              { backgroundColor: colors.primary, width: `${Math.max(taskPct, 2)}%` },
                            ]}
                          />
                        </View>
                      )}
                    </TouchableOpacity>

                    <View style={styles.actionsRow}>
                      {(isRunning || isQueued) && (
                        <TouchableOpacity
                          onPress={() => cancelDownload(task.id)}
                          style={[styles.iconAction, { backgroundColor: 'rgba(255,59,48,0.12)' }]}
                        >
                          <Ionicons name="close" size={18} color="#FF3B30" />
                        </TouchableOpacity>
                      )}

                      {isFailed && canRetryTask(task.id) && (
                        <TouchableOpacity
                          onPress={() => retryDownload(task.id)}
                          style={[styles.iconAction, { backgroundColor: colors.primary + '20' }]}
                        >
                          <Ionicons name="refresh" size={18} color={colors.primary} />
                        </TouchableOpacity>
                      )}

                      {isDone && (
                        <TouchableOpacity
                          onPress={() => handleOpenScreen(task)}
                          style={[styles.iconAction, { backgroundColor: 'rgba(48,209,88,0.14)' }]}
                        >
                          <Ionicons name="open-outline" size={18} color="#30D158" />
                        </TouchableOpacity>
                      )}

                      {(isFailed || isDone) && (
                        <TouchableOpacity
                          onPress={() => dismissTask(task.id)}
                          style={[styles.iconAction, { backgroundColor: colors.border }]}
                        >
                          <Ionicons name="trash-outline" size={16} color={colors.subtext} />
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  floatingWrap: {
    position: 'absolute',
    zIndex: 60,
  },
  miniPill: {
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    overflow: 'hidden',
  },
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  miniTrack: {
    height: 3,
    borderRadius: 2,
    marginTop: 6,
    overflow: 'hidden',
  },
  miniFill: {
    height: '100%',
    borderRadius: 2,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.65)',
  },
  drawerSheet: {
    width: '100%',
    maxHeight: '72%',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 16,
    borderBottomWidth: 1,
  },
  clearBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 1,
    marginRight: 10,
  },
  taskCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 10,
  },
  cardTrack: {
    height: 5,
    borderRadius: 3,
    marginTop: 8,
    overflow: 'hidden',
  },
  cardFill: {
    height: '100%',
    borderRadius: 3,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconAction: {
    width: 34,
    height: 34,
    borderRadius: 17,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
