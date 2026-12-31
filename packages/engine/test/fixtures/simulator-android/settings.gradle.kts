// A small Android app for the simulator tools' real test (test/simulator-real.test.ts, docs/spec/68 S5).
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "Birds"
include(":app")
