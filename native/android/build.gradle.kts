// The Android Gradle plugin has to sit on the ROOT classpath, beside the Kotlin plugin: AGP 9
// compiles Kotlin itself, and the Kotlin plugin loaded here looks up AGP's classes from this
// classloader. Applied only in :app it would load in a child classloader the Kotlin plugin
// cannot see ("Could not generate a decorated class for type KotlinAndroidTarget").
//
// It goes through `buildscript` rather than `plugins { ... apply false }` because only this
// block can skip it: with `-Pbackstage.coreOnly=true` it is left out, so :core still builds
// and tests on a machine that cannot reach Google's Maven repository.
buildscript {
    val coreOnly = providers.gradleProperty("backstage.coreOnly").orNull == "true"
    repositories {
        if (providers.environmentVariable("CI").orNull == "true") maven("https://maven-central.storage-download.googleapis.com/maven2/")
        if (!coreOnly) google()
        mavenCentral()
    }
    dependencies {
        if (!coreOnly) {
            classpath("com.android.tools.build:gradle:${libs.versions.agp.get()}")
            // By its artifact rather than its plugin marker: the marker is not on Google's mirror of
            // Maven Central, so CI fetched it from Maven Central itself and got rate-limited (429).
            classpath("io.github.takahirom.roborazzi:roborazzi-gradle-plugin:${libs.versions.roborazzi.get()}")
        }
    }
}

plugins {
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.serialization) apply false
}
