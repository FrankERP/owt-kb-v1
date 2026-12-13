// The Android app (native/android). `core` is plain Kotlin on the JVM: the sign-in, the session,
// the API and the models, tested with `./gradlew :core:test` on any machine with a JDK. `app` is
// the Android app itself and needs the Android SDK; `-Pbackstage.coreOnly=true` leaves it out, for
// a machine without the SDK (or without access to Google's Maven repository).
pluginManagement {
    repositories {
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
