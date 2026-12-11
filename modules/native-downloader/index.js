import { Platform } from 'react-native';
import { isRunningInExpoGo, requireOptionalNativeModule } from 'expo';

let cachedModule;

export function getNativeDownloader() {
  if (Platform.OS !== 'android' || isRunningInExpoGo()) {
    return null;
  }
  if (cachedModule === undefined) {
    try {
      cachedModule = requireOptionalNativeModule('NativeDownloader');
    } catch (e) {
      cachedModule = null;
    }
  }
  return cachedModule || null;
}

export function isNativeDownloaderAvailable() {
  const mod = getNativeDownloader();
  return Boolean(mod && typeof mod.enqueue === 'function' && typeof mod.getStatus === 'function');
}
