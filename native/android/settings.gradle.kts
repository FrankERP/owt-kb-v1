// The Android app (native/android). `core` is plain Kotlin on the JVM: the sign-in, the session,
// the API and the models, tested with `./gradlew :core:test` on any machine with a JDK. `app` is
// the Android app itself and needs the Android SDK; `-Pbackstage.coreOnly=true` leaves it out, for
// a machine without the SDK (or without access to Google's Maven repository).
// On CI, Google's mirror of Maven Central comes first: GitHub's runners share addresses that Maven
// Central often rate-limits, and Gradle then reports a plugin as "not found". Only on CI, because a
// repository that refuses (rather than lacks) an artifact fails the build instead of falling through.
val onCi = providers.environmentVariable("CI").orNull == "true"

pluginManagement {
    val onCi = providers.environmentVariable("CI").orNull == "true"
    repositories {
        if (onCi) maven("https://maven-central.storage-download.googleapis.com/maven2/")
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google\\.(android|firebase|gms|testing\\.platform).*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        if (onCi) maven("https://maven-central.storage-download.googleapis.com/maven2/")
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google\\.(android|firebase|gms|testing\\.platform).*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
    }
}

rootProject.name = "backstage-android"

include(":core")
if (providers.gradleProperty("backstage.coreOnly").orNull != "true") {
    include(":app")
}
