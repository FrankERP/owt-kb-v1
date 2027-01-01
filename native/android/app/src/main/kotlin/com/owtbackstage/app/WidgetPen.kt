package com.owtbackstage.app

import android.content.Context
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.text.TextPaint
import android.text.TextUtils
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import com.owtbackstage.app.ui.BackstageColors
import com.owtbackstage.core.ServiceKind
import com.owtbackstage.core.Transpose
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin

/** The app's faces, as a picture needs them (`BackstageFonts` is Compose's). */
internal enum class WidgetFace(val font: Int) {
    Display(R.font.advent_pro_semibold),
    Regular(R.font.urbanist_regular),
    Semibold(R.font.urbanist_semibold),
    Extrabold(R.font.urbanist_extrabold),
    Label(R.font.jura_semibold),
}

/** How a text is written. [size] as in the drawing, before [WidgetPen.k] and the phone's letters; [line] is its height in sizes. */
internal data class Ink(val face: WidgetFace, val size: Float, val color: Color, val line: Float = 1f, val tracking: Float = 0f)

/** A text as it landed, for the tests: where its ink is, its size, and whether it lost its end. */
internal data class WidgetWord(val text: String, val box: RectF, val size: Float, val cut: Boolean)

/** A place to touch over the picture: what TalkBack says of it, and the page it opens or the day it chooses. */
internal data class WidgetTap(val box: RectF, val says: String, val path: String? = null, val day: String? = null)

/**
 * What draws a widget's picture, in dp: the canvas is scaled to the phone's pixels. Lines stand as in the drawing's CSS, a
 * text centred in its line by the font's own ascent and descent, so the measures are the same numbers.
 */
internal class WidgetPen(
    context: Context,
    private val canvas: Canvas,
    val width: Float,
    val height: Float,
    val colors: BackstageColors,
    fontScale: Float,
    private val hears: ((WidgetWord) -> Unit)? = null,
) {
    private val faces: Map<WidgetFace, Typeface> = WidgetFace.entries.associateWith { context.resources.getFont(it.font) }
    private val letters = fontScale.coerceIn(1f, MAX_LETTERS)
    val taps = mutableListOf<WidgetTap>()

    /** How much larger than the drawing this widget is; each layout sets it first. */
    var k = 1f

    fun dp(value: Float): Float = value * k

    // Words

    /**
     * A text's size here. The phone's letter size moves what is small to read and leaves the big numbers, as Android's own
     * scale does; nothing goes under [MIN_SIZE].
     */
    fun size(ink: Ink): Float {
        val share = ((27f - ink.size) / 10f).coerceIn(0f, 1f)
        return max(MIN_SIZE, ink.size * k * (1f + (letters - 1f) * share))
    }

    fun tall(ink: Ink, size: Float = size(ink)): Float = size * ink.line

    private fun paint(ink: Ink, size: Float) = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG).apply {
        typeface = faces.getValue(ink.face)
        textSize = size
        letterSpacing = ink.tracking
        color = ink.color.toArgb()
    }

    fun wide(text: String, ink: Ink, size: Float = size(ink)): Float = paint(ink, size).measureText(text)

    /** [ink]'s size, smaller if [text] would not fit in [room]; never under [floor]. */
    fun fitted(text: String, ink: Ink, room: Float, floor: Float = MIN_SIZE): Float {
        val size = size(ink)
        val wide = wide(text, ink, size)
        return if (wide <= room) size else max(minOf(floor, size), size * room / wide * 0.995f)
    }

    fun baseline(ink: Ink, size: Float, top: Float): Float {
        val metrics = paint(ink, size).fontMetrics
        return top + (size * ink.line - (metrics.descent - metrics.ascent)) / 2 - metrics.ascent
    }

    /** Writes at [baseline]. [x] is the text's start, its middle or its end. [whole]: never loses its end (a day, an hour, a key). */
    fun write(text: String, ink: Ink, x: Float, baseline: Float, room: Float = Float.MAX_VALUE, size: Float = size(ink), align: Paint.Align = Paint.Align.LEFT, whole: Boolean = false) {
        if (text.isEmpty()) return
        val paint = paint(ink, size)
        val wide = paint.measureText(text)
        val cut = !whole && wide > room + 0.5f
        val shown = if (cut) TextUtils.ellipsize(text, paint, room, TextUtils.TruncateAt.END).toString() else text
        val start = x - when (align) { Paint.Align.LEFT -> 0f; Paint.Align.CENTER -> paint.measureText(shown) / 2; Paint.Align.RIGHT -> paint.measureText(shown) }
        canvas.drawText(shown, start, baseline, paint)
        hears?.invoke(WidgetWord(shown, inkOf(shown, paint, start, baseline), size, cut))
    }

    /** Where the letters' ink falls: measured eight times larger, because Android answers in whole numbers. */
    private fun inkOf(text: String, paint: TextPaint, x: Float, baseline: Float): RectF {
        val bounds = Rect()
        TextPaint(paint).apply { textSize = paint.textSize * 8 }.getTextBounds(text, 0, text.length, bounds)
        return RectF(x + bounds.left / 8f, baseline + bounds.top / 8f, x + bounds.right / 8f, baseline + bounds.bottom / 8f)
    }

    /** Writes a line whose box starts at [top]; answers where it ends. */
    fun line(text: String, ink: Ink, x: Float, top: Float, room: Float = Float.MAX_VALUE, size: Float = size(ink), align: Paint.Align = Paint.Align.LEFT, whole: Boolean = false): Float {
        write(text, ink, x, baseline(ink, size, top), room, size, align, whole)
        return top + tall(ink, size)
    }

    /** [text] in lines no wider than [room]; past [most], the last one holds the rest. */
    fun wrapped(text: String, ink: Ink, room: Float, most: Int = Int.MAX_VALUE, size: Float = size(ink)): List<String> {
        val paint = paint(ink, size)
        val lines = mutableListOf<String>()
        for (word in text.split(" ")) {
            val last = lines.lastOrNull()
            if (last != null && (lines.size == most || paint.measureText("$last $word") <= room)) lines[lines.size - 1] = "$last $word" else lines += word
        }
        return lines
    }

    // Surfaces

    private fun fillOf(kind: ServiceKind) = when (kind) {
        ServiceKind.Sunday -> colors.dayFillSunday
        ServiceKind.Saturday -> colors.dayFillSaturday
        ServiceKind.Special, ServiceKind.Unknown -> colors.dayFillSpecial
    }

    private fun farOf(kind: ServiceKind) = when (kind) {
        ServiceKind.Sunday -> colors.dayFarSunday
        ServiceKind.Saturday -> colors.dayFarSaturday
        ServiceKind.Special, ServiceKind.Unknown -> colors.dayFarSpecial
    }

    private fun glowOf(kind: ServiceKind) = fillOf(kind).copy(
        alpha = when (kind) {
            ServiceKind.Sunday -> colors.dayGlowSunday
            ServiceKind.Saturday -> colors.dayGlowSaturday
            ServiceKind.Special, ServiceKind.Unknown -> colors.dayGlowSpecial
        },
    )

    /** The few words that name a day, outside its block. */
    fun wordOf(kind: ServiceKind): Color = when (kind) {
        ServiceKind.Sunday -> colors.daySunday
        ServiceKind.Saturday -> colors.daySaturday
        ServiceKind.Special, ServiceKind.Unknown -> colors.daySpecial
    }

    val hair: Color get() = colors.ink.copy(alpha = 0.11f)

    fun fill(box: RectF, color: Color, radius: Float = 0f) {
        canvas.drawRoundRect(box, radius, radius, Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color.toArgb() })
    }

    private fun shade(box: RectF, shader: Shader, radius: Float = 0f) {
        canvas.drawRoundRect(box, radius, radius, Paint(Paint.ANTI_ALIAS_FLAG or Paint.DITHER_FLAG).apply { this.shader = shader })
    }

    /** The day's solid block, lit from one side to the other at [degrees] (the CSS's: 90 goes right, 180 down). */
    fun block(box: RectF, kind: ServiceKind, degrees: Float, radius: Float = 0f) {
        val angle = Math.toRadians(degrees.toDouble())
        val (x, y) = sin(angle).toFloat() to -cos(angle).toFloat()
        val half = (abs(box.width() * x) + abs(box.height() * y)) / 2
        shade(box, LinearGradient(box.centerX() - x * half, box.centerY() - y * half, box.centerX() + x * half, box.centerY() + y * half, fillOf(kind).toArgb(), farOf(kind).toArgb(), Shader.TileMode.CLAMP), radius)
    }

    /** A chosen day's tab: the block's own colour, flat. */
    fun tab(box: RectF, kind: ServiceKind) = fill(box, fillOf(kind))

    /** The light that block throws on the card, from [box]'s own corner. */
    fun light(box: RectF, kind: ServiceKind) {
        val glow = glowOf(kind)
        val shader = RadialGradient(0f, 0f, 1f, intArrayOf(glow.toArgb(), glow.copy(alpha = 0f).toArgb()), floatArrayOf(0f, 0.72f), Shader.TileMode.CLAMP)
        shader.setLocalMatrix(Matrix().apply { setScale(dp(290f), dp(200f)); postTranslate(box.left, box.top) })
        shade(box, shader)
    }

    /** The light under a fader, down to the end of its rail. */
    fun lightDown(box: RectF, kind: ServiceKind) {
        val glow = glowOf(kind)
        shade(box, LinearGradient(0f, box.top, 0f, box.bottom, glow.toArgb(), glow.copy(alpha = 0f).toArgb(), Shader.TileMode.CLAMP))
    }

    /** The key as the rose block it is everywhere else, its right side at [right]. Wider for a long key, never cut. Answers its left side. */
    fun key(key: String, right: Float, middle: Float, wide: Float, tall: Float, letters: Float): Float {
        val shown = Transpose.shown(key)
        val ink = Ink(WidgetFace.Display, letters, colors.onKey)
        val size = fitted(shown, ink, dp(wide) - dp(7f), floor = max(MIN_SIZE, size(ink) * 0.8f))
        val left = right - max(dp(wide), wide(shown, ink, size) + dp(7f))
        val half = max(dp(tall), size * 1.35f) / 2
        fill(RectF(left, middle - half, right, middle + half), colors.keyFill, dp(6f))
        write(shown, ink, (left + right) / 2, baseline(ink, size, middle - size / 2), size = size, align = Paint.Align.CENTER, whole = true)
        return left
    }

    /** «It goes on from the one before»: a turned arrow, drawn because none of the app's faces has one. Answers its width with the space after it. */
    fun turn(x: Float, middle: Float, size: Float, color: Color): Float {
        val w = size * 0.6f
        val path = Path().apply {
            moveTo(x + size * 0.06f, middle - size * 0.36f)
            lineTo(x + size * 0.06f, middle + size * 0.12f)
            lineTo(x + w, middle + size * 0.12f)
            moveTo(x + w - size * 0.2f, middle - size * 0.08f)
            lineTo(x + w, middle + size * 0.12f)
            lineTo(x + w - size * 0.2f, middle + size * 0.32f)
        }
        canvas.drawPath(
            path,
            Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                strokeWidth = size * 0.1f
                strokeCap = Paint.Cap.ROUND
                strokeJoin = Paint.Join.ROUND
                this.color = color.toArgb()
            },
        )
        return w + size * 0.32f
    }

    companion object {
        /** Nothing is written smaller, in dp, whatever the widget's size. */
        const val MIN_SIZE = 11f

        /** The phone's letters count up to here («Tamaño de letra» at 130 %); past it a widget would hold a word or two. */
        const val MAX_LETTERS = 1.3f
    }
}
