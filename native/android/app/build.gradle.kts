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

// Release signing comes from the environment (GitHub secrets in CI). Without it a release
// build is unsigned: nothing secret ever lives in the repository.
val releaseKeystore: String? = System.getenv("BACKSTAGE_ANDROID_KEYSTORE_PATH")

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
        versionName = "0.1.0"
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
