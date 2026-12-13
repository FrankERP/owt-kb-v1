// The Android Gradle plugin is applied in :app only, so `-Pbackstage.coreOnly=true` builds and
// tests :core on a machine that cannot reach Google's Maven repository.
plugins {
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.serialization) apply false
}
