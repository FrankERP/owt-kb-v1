package com.owtbackstage.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import java.io.ByteArrayOutputStream
import kotlin.math.min

/**
 * The photo the person picked, made the way the iPhone makes it: the centre square, at most 1024 px on a side, as a
 * JPEG. ImageDecoder already turns it the right way up (the camera's orientation) and decodes it no larger than needed.
 * Null when it cannot be read.
 */
object PhotoPrep {
    private const val SIDE = 1024
    private const val QUALITY = 85

    fun squareJpeg(context: Context, uri: Uri): ByteArray? = runCatching {
        val source = ImageDecoder.createSource(context.contentResolver, uri)
        val bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val shortest = min(info.size.width, info.size.height)
            if (shortest > SIDE * 2) {
                val scale = shortest / (SIDE * 2)
                decoder.setTargetSize(info.size.width / scale, info.size.height / scale)
            }
        }
        val side = min(bitmap.width, bitmap.height)
        val square = Bitmap.createBitmap(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side)
        val sized = if (side > SIDE) Bitmap.createScaledBitmap(square, SIDE, SIDE, true) else square
        ByteArrayOutputStream().use { out ->
            sized.compress(Bitmap.CompressFormat.JPEG, QUALITY, out)
            out.toByteArray()
        }
    }.getOrNull()
}
