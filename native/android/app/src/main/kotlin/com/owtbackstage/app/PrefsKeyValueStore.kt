package com.owtbackstage.app

import android.content.Context
import com.owtbackstage.core.KeyValueStore

/** A few strings kept across launches in one SharedPreferences file (the profile's theme, for one). */
class PrefsKeyValueStore(context: Context, name: String) : KeyValueStore {
    private val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)

    override fun get(key: String): String? = prefs.getString(key, null)

    override fun set(key: String, value: String?) {
        prefs.edit().apply { if (value == null) remove(key) else putString(key, value) }.apply()
    }
}
