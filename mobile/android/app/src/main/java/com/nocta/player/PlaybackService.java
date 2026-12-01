package com.nocta.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Base64;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Пока есть трек, программа держит службу переднего плана: иначе Android усыпит WebView и Node.js,
 * и музыка остановится, стоит выключить экран. Заодно это обложка, шкала времени и кнопки в шторке,
 * на экране блокировки, в Dynamic Island / Live Island и в наушниках.
 */
public class PlaybackService extends Service {

    static final String ACTION_STATE = "com.nocta.player.STATE";
    static final String ACTION_COMMAND = "com.nocta.player.COMMAND";
    static final String CHANNEL = "playback";
    static final int NOTE_ID = 1;
    private static final int MAX_ART_PX = 512;
    static boolean running;

    private MediaSession session;
    private PowerManager.WakeLock wake;
    private ExecutorService artLoader;
    private Handler mainHandler;
    private boolean playing;
    private String title = "";
    private String artist = "";
    private String album = "";
    private String coverUrl = "";
    private String loadedCoverUrl = "";
    private Bitmap coverBitmap;
    private long positionMs = 0L;
    private long durationMs = 0L;
    private float speed = 1f;

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        artLoader = Executors.newSingleThreadExecutor();
        mainHandler = new Handler(Looper.getMainLooper());

        NotificationManager manager = getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Воспроизведение", NotificationManager.IMPORTANCE_LOW);
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);

        session = new MediaSession(this, "Nocta");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { NoctaNativePlugin.mediaCommand("toggle"); }
            @Override public void onPause() { NoctaNativePlugin.mediaCommand("toggle"); }
            @Override public void onSkipToNext() { NoctaNativePlugin.mediaCommand("next"); }
            @Override public void onSkipToPrevious() { NoctaNativePlugin.mediaCommand("prev"); }
            @Override public void onSeekTo(long pos) { NoctaNativePlugin.mediaSeek(pos); }
        });
        session.setActive(true);
        wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Nocta:playback");
        wake.setReferenceCounted(false);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_COMMAND.equals(intent.getAction())) {
            NoctaNativePlugin.mediaCommand(intent.getStringExtra("command"));
        } else if (intent != null && ACTION_STATE.equals(intent.getAction())) {
            String nextTitle = intent.getStringExtra("title");
            String nextArtist = intent.getStringExtra("artist");
            String nextAlbum = intent.getStringExtra("album");
            String nextCover = intent.getStringExtra("cover");
            boolean sameTrack = nextTitle != null && nextTitle.equals(title)
                && ((nextArtist == null && artist == null) || (nextArtist != null && nextArtist.equals(artist)));
            playing = intent.getBooleanExtra("playing", false);
            title = nextTitle != null ? nextTitle : "";
            artist = nextArtist != null ? nextArtist : "";
            album = nextAlbum != null ? nextAlbum : "";
            coverUrl = nextCover != null ? nextCover : "";
            long nextPos = Math.max(0L, intent.getLongExtra("positionMs", 0L));
            long nextDur = Math.max(0L, intent.getLongExtra("durationMs", 0L));
            positionMs = nextPos;
            // При короткой буферизации того же трека не стираем уже известную длительность.
            durationMs = nextDur > 0L ? nextDur : (sameTrack ? durationMs : 0L);
            float nextSpeed = intent.getFloatExtra("speed", 1f);
            speed = nextSpeed > 0f ? nextSpeed : 1f;
            maybeLoadCover(coverUrl);
        }
        if (title == null || title.isEmpty()) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }
        update();
        return START_NOT_STICKY;
    }

    private void maybeLoadCover(String url) {
        if (url.isEmpty()) {
            loadedCoverUrl = "";
            coverBitmap = null;
            return;
        }
        if (url.equals(loadedCoverUrl)) return;
        loadedCoverUrl = url;
        coverBitmap = null;
        if (artLoader == null || artLoader.isShutdown()) return;
        artLoader.execute(() -> {
            Bitmap bmp = fetchBitmap(url);
            if (bmp == null) return;
            mainHandler.post(() -> {
                if (!running || !url.equals(coverUrl)) return;
                coverBitmap = bmp;
                update();
            });
        });
    }

    private Bitmap fetchBitmap(String url) {
        try {
            Bitmap raw;
            if (url.startsWith("data:")) {
                int comma = url.indexOf(',');
                if (comma < 0) return null;
                byte[] bytes = Base64.decode(url.substring(comma + 1), Base64.DEFAULT);
                raw = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            } else if (url.startsWith("https://") || url.startsWith("http://")) {
                HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(8000);
                conn.setRequestProperty("User-Agent", "Nocta/0.99 (Android)");
                try (InputStream in = conn.getInputStream()) {
                    raw = BitmapFactory.decodeStream(in);
                } finally {
                    conn.disconnect();
                }
            } else {
                return null;
            }
            if (raw == null) return null;
            int maxDim = Math.max(raw.getWidth(), raw.getHeight());
            if (maxDim <= MAX_ART_PX) return raw;
            float scale = (float) MAX_ART_PX / maxDim;
            Bitmap scaled = Bitmap.createScaledBitmap(raw, Math.max(1, Math.round(raw.getWidth() * scale)), Math.max(1, Math.round(raw.getHeight() * scale)), true);
            if (scaled != raw) raw.recycle();
            return scaled;
        } catch (Exception ignored) {
            return null;
        }
    }

    private void update() {
        MediaMetadata.Builder meta = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist);
        if (album != null && !album.isEmpty()) meta.putString(MediaMetadata.METADATA_KEY_ALBUM, album);
        if (durationMs > 0L) meta.putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs);
        if (coverBitmap != null) {
            meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, coverBitmap);
            meta.putBitmap(MediaMetadata.METADATA_KEY_ART, coverBitmap);
            meta.putBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON, coverBitmap);
        }
        session.setMetadata(meta.build());

        long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
            | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS;
        if (durationMs > 0L) actions |= PlaybackState.ACTION_SEEK_TO;
        long clampedPos = durationMs > 0L ? Math.min(positionMs, durationMs) : positionMs;
        session.setPlaybackState(new PlaybackState.Builder()
            .setActions(actions)
            .setState(
                playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                durationMs > 0L ? clampedPos : PlaybackState.PLAYBACK_POSITION_UNKNOWN,
                playing ? speed : 0f,
                SystemClock.elapsedRealtime()
            )
            .build());

        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Notification.Builder nb = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_nocta)
            .setContentTitle(title)
            .setContentText(artist)
            .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT))
            .setOngoing(playing)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(action(android.R.drawable.ic_media_previous, "Предыдущий", "prev", 1))
            .addAction(playing
                ? action(android.R.drawable.ic_media_pause, "Пауза", "toggle", 2)
                : action(android.R.drawable.ic_media_play, "Играть", "toggle", 2))
            .addAction(action(android.R.drawable.ic_media_next, "Следующий", "next", 3))
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        if (coverBitmap != null) nb.setLargeIcon(coverBitmap);
        Notification note = nb.build();

        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        else startForeground(NOTE_ID, note);
        // Экран погас: процессор не должен засыпать посреди трека, но и не держим его на паузе.
        if (playing) wake.acquire(6 * 60 * 60 * 1000L);
        else if (wake.isHeld()) wake.release();
    }

    private Notification.Action action(int icon, String label, String command, int code) {
        Intent intent = new Intent(this, PlaybackService.class).setAction(ACTION_COMMAND).putExtra("command", command);
        PendingIntent pending = PendingIntent.getService(this, code, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Action.Builder(Icon.createWithResource(this, icon), label, pending).build();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Программу смахнули из списка недавних: музыка без окна не управляется, закрываемся целиком.
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        running = false;
        if (artLoader != null) artLoader.shutdownNow();
        if (wake.isHeld()) wake.release();
        session.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
