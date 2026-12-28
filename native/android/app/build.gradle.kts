// The Android app (ADR-0091 native client, phase 1: the member screens). Built only in CI
// (.github/workflows/android.yml): a cloud session cannot download the Android SDK, so the
// logic lives in :core, a plain JVM module tested anywhere, and this module only draws it.
//
// AGP 9 compiles Kotlin itself (built-in Kotlin), so the Kotlin Android plugin is not applied.
plugins {
    // On the root classpath already (see the root build file), so no version here.
    id("com.android.application")
    alias(libs.plugins.kotlin.compose)
    id("io.github.takahirom.roborazzi") // on the root classpath too
}

// Push: the Firebase app this build talks to, read from `google-services.json` (the file the Firebase
// console hands out when the Android app is added; it names the project, it is not a secret, like the
// iPhone's GoogleService-Info.plist). Read here instead of with Google's services plugin so a build
// without the file still compiles: the app then simply has no push. Only the client whose package is
// the app's own counts.
data class FirebaseClient(val appId: String, val apiKey: String, val projectId: String, val senderId: String)

val firebaseClient: FirebaseClient? = file("google-services.json").takeIf { it.exists() }?.let { json ->
    @Suppress("UNCHECKED_CAST")
    val root = groovy.json.JsonSlurper().parse(json) as Map<String, Any?>
    val project = root["project_info"] as? Map<String, Any?> ?: return@let null
    val clients = root["client"] as? List<Map<String, Any?>> ?: return@let null
    val client = clients.firstOrNull { c ->
        val info = c["client_info"] as? Map<String, Any?>
        val android = info?.get("android_client_info") as? Map<String, Any?>
        android?.get("package_name") == "com.owtBackstage.app"
    } ?: return@let null
    val info = client["client_info"] as Map<String, Any?>
    val key = (client["api_key"] as? List<Map<String, Any?>>)?.firstOrNull()?.get("current_key") as? String
    val appId = info["mobilesdk_app_id"] as? String
    val projectId = project["project_id"] as? String
    val sender = project["project_number"] as? String
    if (appId == null || key == null || projectId == null || sender == null) null else FirebaseClient(appId, key, projectId, sender)
}

// Release signing comes from the environment (GitHub secrets in CI). Without it a release
// build is unsigned: nothing secret ever lives in the repository.
val releaseKeystore: String? = System.getenv("BACKSTAGE_ANDROID_KEYSTORE_PATH")

// The hidden voice test (docs/VOICE_PROBE.md): only a build made with this set carries the screen and may ask for the
// microphone. Every other build compiles `src/noprobe`, an empty door with the same name.
val voiceProbe: Boolean = System.getenv("BACKSTAGE_VOICE_PROBE") == "true"

android {
    namespace = "com.owtbackstage.app"
    // Compose 1.13 (BOM 2026.12) is built against API 37.1, and AAR metadata makes every app that
    // uses it compile against at least that. targetSdk stays 36, the level Play currently asks for:
    // compiling against newer APIs changes no runtime behavior.
    compileSdk {
        version = release(37) {
            minorApiLevel = 1
        }
    }

    defaultConfig {
        // The id the old Capacitor shell reserved (never published), kept so nothing new is claimed.
        applicationId = "com.owtBackstage.app"
        minSdk = 31
        targetSdk = 36
        versionCode = (System.getenv("BACKSTAGE_ANDROID_VERSION_CODE") ?: "1").toInt()
        versionName = "1.5.0"
        // Empty without google-services.json: PushPlatform then leaves Firebase off.
        buildConfigField("String", "FIREBASE_APP_ID", "\"${firebaseClient?.appId.orEmpty()}\"")
        buildConfigField("String", "FIREBASE_API_KEY", "\"${firebaseClient?.apiKey.orEmpty()}\"")
        buildConfigField("String", "FIREBASE_PROJECT_ID", "\"${firebaseClient?.projectId.orEmpty()}\"")
        buildConfigField("String", "FIREBASE_SENDER_ID", "\"${firebaseClient?.senderId.orEmpty()}\"")
    }

    signingConfigs {
        if (releaseKeystore != null) {
            create("release") {
                storeFile = file(releaseKeystore)
                storePassword = System.getenv("BACKSTAGE_ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("BACKSTAGE_ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("BACKSTAGE_ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            // A debug build signs in against `next dev` on the computer (adb reverse tcp:3000 tcp:3000):
            // the private scheme is accepted only there. -Pbackstage.origin=... points it elsewhere.
            val origin = (project.findProperty("backstage.origin") as String?) ?: "http://localhost:3000"
            buildConfigField("String", "BACKSTAGE_ORIGIN", "\"$origin\"")
            applicationIdSuffix = ".debug"
            resValue("string", "app_name", "Backstage Dev")
        }
        release {
            buildConfigField("String", "BACKSTAGE_ORIGIN", "\"https://owt-backstage.vercel.app\"")
            resValue("string", "app_name", "Backstage")
            isMinifyEnabled = false
            if (releaseKeystore != null) signingConfig = signingConfigs.getByName("release")
        }
    }

    sourceSets {
        getByName("main").kotlin.directories.add(if (voiceProbe) "src/probe/kotlin" else "src/noprobe/kotlin")
        if (voiceProbe) {
            getByName("test").kotlin.directories.add("src/testProbe/kotlin")
            // Merged over the app's own manifest, which stays as it is.
            getByName("debug").manifest.srcFile("src/probe/AndroidManifest.xml")
            getByName("release").manifest.srcFile("src/probe/AndroidManifest.xml")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
        resValues = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    testOptions {
        unitTests {
            isIncludeAndroidResources = true
        }
    }

    packaging {
        resources.excludes += setOf("/META-INF/{AL2.0,LGPL2.1}", "/META-INF/versions/9/OSGI-INF/MANIFEST.MF")
    }
}

roborazzi {
    outputDir.set(file("build/outputs/roborazzi"))
}

dependencies {
    implementation(project(":core"))
    implementation(libs.kotlinx.coroutines.android)

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.browser)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.coil.compose)
    implementation(libs.coil.network.okhttp)
    implementation(libs.androidx.media3.exoplayer)
    implementation(libs.androidx.media3.session)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)
    implementation(libs.androidx.fragment)
    debugImplementation(libs.androidx.compose.ui.tooling)
    debugImplementation(libs.androidx.compose.ui.test.manifest)

    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(platform(libs.androidx.compose.bom))
    testImplementation(libs.androidx.compose.ui.test.junit4)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)
    testImplementation(libs.roborazzi.junit.rule)
}
