plugins { id("com.android.library"); id("org.jetbrains.kotlin.android"); id("org.jetbrains.kotlin.plugin.compose"); id("org.jetbrains.kotlin.plugin.serialization") }
android { namespace = "dev.scenariodriven.compose"; compileSdk = 35; defaultConfig { minSdk = 26; testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner" }; buildFeatures { compose = true }; compileOptions { sourceCompatibility = JavaVersion.VERSION_21; targetCompatibility = JavaVersion.VERSION_21 }; kotlinOptions { jvmTarget = "21" }; System.getenv("SDA_UI_WORKSPACE")?.let { workspace -> sourceSets.getByName("androidTest").assets.srcDir(file("$workspace/projected/android-compose/authority")) } }
dependencies {
  implementation("androidx.activity:activity-compose:1.9.2")
  implementation("androidx.compose.material3:material3:1.3.0")
  implementation("androidx.compose.ui:ui:1.7.1")
  implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
  implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
  androidTestImplementation("androidx.compose.ui:ui-test-junit4:1.7.1")
  debugImplementation("androidx.compose.ui:ui-test-manifest:1.7.1")
}
