plugins {
    id("com.android.application")
}

android {
    namespace = "dev.piopio.sample.birds"
    compileSdk = 35
    // The build-tools the SDK has: AGP would try to install its own default, and can't from the sandbox.
    buildToolsVersion = "35.0.0"
    defaultConfig {
        applicationId = "dev.piopio.sample.birds"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }
}
