plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
    id("com.chaquo.python")
}

android {
    namespace = "org.fluidmusic.android"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "io.github.lin8x.fluidmusic"
        minSdk = 28
        targetSdk = 37
        // The version lives in VERSION at the repository root (scripts/version.sh).
        val appVersion = rootProject.file("../../VERSION").readText().trim()
        val (maj, min, pat) = appVersion.substringBefore("-").split(".").map { it.toInt() }
        versionCode = maj * 1_000_000 + min * 1_000 + pat
        versionName = appVersion
        // SHA-256 of the official release signing certificate (as apksigner
        // prints it), shown in About and updates. Empty until it exists.
        val certFile = rootProject.file("../../docs/android-cert.sha256")
        val officialCert = if (certFile.exists()) certFile.readText().uppercase().filter { it in "0123456789ABCDEF:" } else ""
        buildConfigField("String", "OFFICIAL_CERT_SHA256", "\"$officialCert\"")
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // The same phones as the Rust libraries (scripts/build-rust.sh); Python needs them listed.
        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64")
        }
    }

    // Release builds are signed with the official keystore in CI (scripts/keys.sh puts it in
    // GitHub secrets); local release builds fall back to the debug key so they still install.
    signingConfigs {
        val ks = System.getenv("ANDROID_KEYSTORE_PATH")
        if (ks != null && file(ks).exists()) {
            create("release") {
                storeFile = file(ks)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS") ?: "fluidmusic"
                keyPassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                storeType = "PKCS12"
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    // The instrument model for the visuals, shared with the web app (scripts/instruments-model.py).
    sourceSets.getByName("main").assets.srcDir("../../desktop/public/models")
    // The Rewind show, also shared (npm run build:rewind in apps/desktop).
    sourceSets.getByName("main").assets.srcDir("../../rewind")
    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

kotlin {
    jvmToolchain(17)
}

// Python for yt-dlp downloads (data/Downloader.kt, src/main/python). yt-dlp
// itself isn't bundled: it's fetched from its GitHub releases, checksum-checked,
// when downloads are turned on. 3.11 is the newest Python that still runs on
// 32-bit phones and TV boxes (armeabi-v7a), and yt-dlp supports it.
chaquopy {
    defaultConfig {
        version = "3.11"
        // Compiling to bytecode needs Python 3.11 on the build machine. The
        // phone compiles what it uses instead, so any machine can build the app.
        pyc {
            src = false
            pip = false
            stdlib = false
        }
    }
}

// The vault (profiles, locks, sync and backup crypto) is the same Rust code
// as every other FluidMusic app. Build it for Android before compiling.
val buildRust by tasks.registering(Exec::class) {
    description = "Builds fluidmusic-ffi for Android and generates its Kotlin bindings"
    workingDir = rootProject.projectDir
    commandLine("bash", "scripts/build-rust.sh")
    inputs.dir("../../../vault/src")
    inputs.dir("../../../ffi/src")
    outputs.dir("src/main/jniLibs")
    outputs.dir("src/main/java/org/fluidmusic/vault")
    onlyIf { !project.hasProperty("skipRust") }
}
tasks.named("preBuild") { dependsOn(buildRust) }

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.12.00")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.tv:tv-material:1.1.0")
    implementation("androidx.media3:media3-exoplayer:1.11.1")
    implementation("androidx.media3:media3-session:1.11.1")
    implementation("androidx.work:work-runtime-ktx:2.10.5")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("io.coil-kt.coil3:coil-compose:3.6.3")
    implementation("io.coil-kt.coil3:coil-network-okhttp:3.6.3")
    // Scanning a server's QR code: the camera, and a reader that works on the device.
    implementation("androidx.camera:camera-camera2:1.6.2")
    implementation("androidx.camera:camera-lifecycle:1.6.2")
    implementation("androidx.camera:camera-view:1.6.2")
    implementation("com.google.zxing:core:3.6.0")
    // UniFFI's Kotlin bindings call the Rust library through JNA.
    implementation("net.java.dev.jna:jna:5.19.1@aar")

    testImplementation("junit:junit:4.13.2")
    testImplementation("net.java.dev.jna:jna:5.19.1")
    debugImplementation("androidx.compose.ui:ui-tooling")
}

// JVM unit tests load the host build of the Rust library through JNA.
tasks.withType<Test>().configureEach {
    systemProperty("jna.library.path", rootProject.projectDir.resolve("../../target/debug").absolutePath)
}
