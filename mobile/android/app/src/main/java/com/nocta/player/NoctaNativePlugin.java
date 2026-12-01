package com.nocta.player;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.OutputStream;

/**
 * То, чего нет в WebView и Node.js: уведомления о сообщениях, фоновое воспроизведение с кнопками
 * в шторке и на экране блокировки, окно сохранения документа, доступ к музыке телефона, перезапуск.
 */
@CapacitorPlugin(
    name = "NoctaNative",
    permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
        @Permission(alias = "audio", strings = { Manifest.permission.READ_MEDIA_AUDIO }),
        @Permission(alias = "storage", strings = { Manifest.permission.READ_EXTERNAL_STORAGE })
    }
)
public class NoctaNativePlugin extends Plugin {

    static final String CHANNEL_MESSAGES = "messages";
    static final String EXTRA_NOTE = "nocta_note";
    private static NoctaNativePlugin instance;

    @Override
    public void load() {
        instance = this;
        NotificationManager manager = getContext().getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL_MESSAGES, "Сообщения друзей", NotificationManager.IMPORTANCE_HIGH));
        handleIntent(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        if (intent == null || !intent.hasExtra(EXTRA_NOTE)) return;
        int id = intent.getIntExtra(EXTRA_NOTE, 0);
        intent.removeExtra(EXTRA_NOTE);
        JSObject data = new JSObject();
        data.put("id", id);
        notifyListeners("notificationClick", data, true);
    }

    /** Кнопки шторки, наушников и экрана блокировки: toggle, next, prev, seek:<ms>. */
    static void mediaCommand(String command) {
        if (instance == null) return;
        JSObject data = new JSObject();
        data.put("command", command);
        instance.notifyListeners("mediaCommand", data, true);
    }

    static void mediaSeek(long posMs) {
        mediaCommand("seek:" + Math.max(0L, posMs));
    }

    // ---------- уведомления ----------

    @PluginMethod
    public void notify(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notifyPermission");
            return;
        }
        showNote(call);
    }

    @PermissionCallback
    private void notifyPermission(PluginCall call) {
        if (getPermissionState("notifications") == PermissionState.GRANTED) showNote(call);
        else call.resolve();
    }

    private void showNote(PluginCall call) {
        int id = call.getInt("id", 0);
        Intent open = new Intent(getContext(), MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        open.putExtra(EXTRA_NOTE, id);
        PendingIntent tap = PendingIntent.getActivity(getContext(), 1000 + id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder note = new NotificationCompat.Builder(getContext(), CHANNEL_MESSAGES)
            .setSmallIcon(R.drawable.ic_stat_nocta)
            .setContentTitle(call.getString("title", "Nocta"))
            .setContentText(call.getString("body", ""))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(call.getString("body", "")))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(tap);
        getContext().getSystemService(NotificationManager.class).notify(1000 + id, note.build());
        call.resolve();
    }

    // ---------- фоновое воспроизведение ----------

    /**
     * PluginCall.getLong в Capacitor проверяет только instanceof Long, а JSONObject для чисел
     * меньше 2^31 (длительность и позиция любой песни в мс) хранит Integer — поэтому getLong
     * всегда возвращал 0. Читаем через Number, чтобы принимались Integer, Long и Double.
     */
    private static long getLongArg(PluginCall call, String name) {
        Object raw = call.getData().opt(name);
        if (raw instanceof Number) return Math.max(0L, ((Number) raw).longValue());
        return 0L;
    }

    @PluginMethod
    public void media(PluginCall call) {
        Intent intent = new Intent(getContext(), PlaybackService.class);
        intent.setAction(PlaybackService.ACTION_STATE);
        intent.putExtra("playing", call.getBoolean("playing", false));
        intent.putExtra("title", call.getString("title", ""));
        intent.putExtra("artist", call.getString("artist", ""));
        intent.putExtra("album", call.getString("album", ""));
        intent.putExtra("cover", call.getString("cover", ""));
        intent.putExtra("positionMs", getLongArg(call, "positionMs"));
        intent.putExtra("durationMs", getLongArg(call, "durationMs"));
        intent.putExtra("speed", call.getFloat("speed", 1f));
        boolean hasTrack = !call.getString("title", "").isEmpty();
        if (hasTrack) ContextCompat.startForegroundService(getContext(), intent);
        else if (PlaybackService.running) getContext().startService(intent);
        call.resolve();
    }

    // ---------- файлы ----------

    @PluginMethod
    public void saveDocument(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        String name = call.getString("name", "nocta.json");
        intent.setType(name.endsWith(".json") ? "application/json" : "audio/x-mpegurl");
        intent.putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, intent, "documentPicked");
    }

    @ActivityCallback
    private void documentPicked(PluginCall call, ActivityResult result) {
        JSObject out = new JSObject();
        if (result.getData() != null && result.getData().getData() != null) out.put("uri", result.getData().getData().toString());
        call.resolve(out);
    }

    @PluginMethod
    public void writeDocument(PluginCall call) {
        try (OutputStream stream = getContext().getContentResolver().openOutputStream(Uri.parse(call.getString("uri")), "wt")) {
            stream.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (Exception e) {
            call.reject("Не удалось сохранить файл: " + e.getMessage());
        }
    }

    /** Чтение музыки из памяти телефона: Node открывает файлы по пути, это даёт разрешение на аудио. */
    @PluginMethod
    public void requestMedia(PluginCall call) {
        String alias = Build.VERSION.SDK_INT >= 33 ? "audio" : "storage";
        if (getPermissionState(alias) == PermissionState.GRANTED) {
            resolveGranted(call, true);
            return;
        }
        requestPermissionForAlias(alias, call, "mediaPermission");
    }

    @PermissionCallback
    private void mediaPermission(PluginCall call) {
        String alias = Build.VERSION.SDK_INT >= 33 ? "audio" : "storage";
        resolveGranted(call, getPermissionState(alias) == PermissionState.GRANTED);
    }

    private void resolveGranted(PluginCall call, boolean granted) {
        JSObject out = new JSObject();
        out.put("granted", granted);
        call.resolve(out);
    }

    // ---------- прочее ----------

    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("https://")) {
            call.reject("Только https");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    /** Node.js запускается один раз за жизнь процесса, поэтому перезапуск программы это новый процесс. */
    @PluginMethod
    public void restart(PluginCall call) {
        Context context = getContext();
        Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        PendingIntent pending = PendingIntent.getActivity(context, 7, launch, PendingIntent.FLAG_CANCEL_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        context.getSystemService(AlarmManager.class).set(AlarmManager.RTC, System.currentTimeMillis() + 400, pending);
        call.resolve();
        context.stopService(new Intent(context, PlaybackService.class));
        getActivity().finishAffinity();
        Runtime.getRuntime().exit(0);
    }
}
