# The Rust vault is reached through JNA and UniFFI's generated bindings, which look up classes,
# fields and methods by name at run time.
-keep class com.sun.jna.** { *; }
-keepclassmembers class * extends com.sun.jna.** { public *; }
-keep class org.fluidmusic.vault.** { *; }
-dontwarn java.awt.**
-dontwarn com.sun.jna.**
# kotlinx.serialization keeps its own generated serializers through the library's rules.
# WorkManager's Room database is created by reflection.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
