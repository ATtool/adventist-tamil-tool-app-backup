package expo.modules.nativedownloader

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.Environment
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class NativeDownloaderModule : Module() {
  private fun getDownloadManager(): Pair<Context, DownloadManager> {
    val context = appContext.reactContext
      ?: throw IllegalStateException("React context is unavailable")
    val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
      ?: throw IllegalStateException("Android DownloadManager is unavailable")
    return context to dm
  }

  override fun definition() = ModuleDefinition {
    Name("NativeDownloader")

    AsyncFunction("enqueue") { url: String, fileName: String, title: String, description: String, headers: Map<String, String>? ->
      val (context, dm) = getDownloadManager()
      val safeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
      val extDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
      if (extDir != null) {
        if (!extDir.exists()) extDir.mkdirs()
        val stale = File(extDir, safeName)
        if (stale.exists()) stale.delete()
      }

      val request = DownloadManager.Request(Uri.parse(url)).apply {
        setTitle(title)
        setDescription(description)
        setAllowedOverMetered(true)
        setAllowedOverRoaming(true)
        setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, safeName)
        try {
          setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
        } catch (_: SecurityException) {
          setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
        }
        headers?.forEach { (key, value) ->
          if (key.isNotBlank() && value.isNotBlank()) {
            addRequestHeader(key, value)
          }
        }
      }

      val downloadId = dm.enqueue(request)
      return@AsyncFunction downloadId.toString()
    }

    AsyncFunction("getStatus") { downloadIdStr: String ->
      val (_, dm) = getDownloadManager()
      val id = downloadIdStr.toLongOrNull()
        ?: return@AsyncFunction mapOf("status" to "unknown")

      val query = DownloadManager.Query().setFilterById(id)
      dm.query(query)?.use { cursor ->
        if (!cursor.moveToFirst()) {
          return@AsyncFunction mapOf("status" to "unknown")
        }

        val statusCode = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
        val bytesDownloaded = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
        val totalBytes = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
        val localUriIdx = cursor.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI)
        val localUri = if (localUriIdx >= 0) cursor.getString(localUriIdx) else null
        val reasonIdx = cursor.getColumnIndex(DownloadManager.COLUMN_REASON)
        val reason = if (reasonIdx >= 0) cursor.getInt(reasonIdx) else 0

        val status = when (statusCode) {
          DownloadManager.STATUS_PENDING -> "pending"
          DownloadManager.STATUS_RUNNING -> "running"
          DownloadManager.STATUS_PAUSED -> "paused"
          DownloadManager.STATUS_SUCCESSFUL -> "successful"
          DownloadManager.STATUS_FAILED -> "failed"
          else -> "unknown"
        }

        return@AsyncFunction mapOf(
          "status" to status,
          "bytesDownloaded" to bytesDownloaded.toDouble(),
          "totalBytes" to totalBytes.toDouble(),
          "localUri" to localUri,
          "reason" to reason
        )
      }

      return@AsyncFunction mapOf("status" to "unknown")
    }

    AsyncFunction("remove") { downloadIdStr: String ->
      val (_, dm) = getDownloadManager()
      val id = downloadIdStr.toLongOrNull() ?: return@AsyncFunction false
      return@AsyncFunction dm.remove(id) > 0
    }
  }
}
