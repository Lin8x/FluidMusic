plugins {
    id("com.android.application") version "9.5.3" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.5.0" apply false
    id("org.jetbrains.kotlin.plugin.serialization") version "2.5.0" apply false
    // Python in the app, for running yt-dlp (fetched when downloads are turned on).
    id("com.chaquo.python") version "17.2.0" apply false
}
