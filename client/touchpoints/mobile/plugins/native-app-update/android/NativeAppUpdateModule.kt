package garden.memex.mobile

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.install.model.UpdateAvailability

class NativeAppUpdateModule(
    private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {
    override fun getName(): String = MODULE_NAME

    @ReactMethod
    fun checkForUpdate(promise: Promise) {
        val appUpdateManager = AppUpdateManagerFactory.create(reactContext)

        appUpdateManager.appUpdateInfo
            .addOnSuccessListener { appUpdateInfo ->
                val result = Arguments.createMap()
                val isAvailable =
                    appUpdateInfo.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE

                result.putBoolean("isAvailable", isAvailable)
                if (isAvailable) {
                    result.putInt(
                        "availableVersionCode",
                        appUpdateInfo.availableVersionCode(),
                    )
                }

                promise.resolve(result)
            }
            .addOnFailureListener { error ->
                promise.reject(
                    "native_app_update_check_failed",
                    "Failed to check Android app update availability.",
                    error,
                )
            }
    }

    private companion object {
        const val MODULE_NAME = "NativeAppUpdateModule"
    }
}
