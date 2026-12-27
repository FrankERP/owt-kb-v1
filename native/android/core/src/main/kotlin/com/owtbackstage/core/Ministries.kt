package com.owtbackstage.core

// The ministry switch (Frank 2026-12-11, the iPhone's `MainDestinations`): someone in more than one ministry sees one at
// a time, chosen from the top bar, and each ministry shows what someone in only that ministry sees. Cosmetic: every door
// still decides on live access.

/** A screen of the signed-in area, in the tab bar's order. */
enum class Destination { Home, Calendar, Library, Admin, Jovenes, Kids }

object MainDestinations {
    private fun Me.worship() = role == "super-admin" || "worship" in ministries
    private fun Me.jovenes() = role == "super-admin" || "jovenes" in ministries

    /** A Kids member, or a Kids manager who is not one (K D0, A1): the web shows the section to both. */
    private fun Me.kids() = role == "super-admin" || "kids" in ministries || "kids" in managesMinistries

    /** A Kids MEMBER (or a super-admin): the Kids page's push invite is theirs. */
    private fun Me.kidsMember() = role == "super-admin" || "kids" in ministries

    /**
     * Every destination this person has. Inicio is Alabanza's; someone in neither Jóvenes nor Kids keeps it too. Admin
     * (an admin or super-admin, [Me.reviewsProposals]) comes after Biblioteca, the web's phone bar; an admin outside
     * Alabanza gets it after their ministries.
     */
    fun of(me: Me): List<Destination> = buildList {
        if (me.worship() || (!me.jovenes() && !me.kids())) add(Destination.Home)
        if (me.worship()) {
            addAll(listOf(Destination.Calendar, Destination.Library))
            if (me.reviewsProposals) add(Destination.Admin)
        }
        if (me.jovenes()) add(Destination.Jovenes)
        if (me.kids()) add(Destination.Kids)
        if (!me.worship() && me.reviewsProposals) add(Destination.Admin)
    }

    /** The ministries the top bar switches between, in the web's order: Alabanza, Kids, Jóvenes. One or none: no switch. */
    fun ministries(me: Me): List<AppMinistry> = buildList {
        if (me.worship()) add(AppMinistry.Worship)
        if (me.kids()) add(AppMinistry.Kids)
        if (me.jovenes()) add(AppMinistry.Jovenes)
    }

    /** The ministry a stored choice names, if the person still has it; else their first. */
    fun showing(stored: String?, options: List<AppMinistry>): AppMinistry =
        options.firstOrNull { it.wire == stored } ?: options.firstOrNull() ?: AppMinistry.Worship

    /**
     * The destinations while one ministry shows: Alabanza its four, Jóvenes and Kids their one screen. Admin is
     * Alabanza's; an admin outside Alabanza keeps it in every ministry, as [of] gives it to them.
     */
    fun of(me: Me, showing: AppMinistry): List<Destination> {
        val all = of(me)
        val options = ministries(me)
        if (options.size <= 1) return all
        val shown = if (showing in options) showing else options.first()
        val withWorship = AppMinistry.Worship in options
        val mine = when (shown) {
            AppMinistry.Worship -> setOf(Destination.Home, Destination.Calendar, Destination.Library, Destination.Admin)
            AppMinistry.Jovenes -> if (withWorship) setOf(Destination.Jovenes) else setOf(Destination.Jovenes, Destination.Admin)
            AppMinistry.Kids -> if (withWorship) setOf(Destination.Kids) else setOf(Destination.Kids, Destination.Admin)
        }
        return all.filter { it in mine }
    }

    /** A Kids MEMBER (or super-admin) lands on the Sundays; a manager who is not a member on the planner (K D0). */
    fun kidsOpensPlanner(me: Me): Boolean = me.role != "super-admin" && "kids" !in me.ministries

    /** Where «Mi disponibilidad» lives: the Calendario, else Inicio, else Jóvenes, else Kids. */
    fun availabilityIn(set: List<Destination>): Destination =
        listOf(Destination.Calendar, Destination.Home, Destination.Jovenes, Destination.Kids).firstOrNull { it in set } ?: Destination.Home

    /** The ministry a screen belongs to. */
    fun ministryOf(destination: Destination): AppMinistry = when (destination) {
        Destination.Jovenes -> AppMinistry.Jovenes
        Destination.Kids -> AppMinistry.Kids
        else -> AppMinistry.Worship
    }

    /**
     * Who gets Jóvenes' or Kids' push invite at the top of that page: only someone with no Alabanza Inicio (Inicio has
     * its own), on Jóvenes if they are in it, otherwise on Kids, never twice.
     */
    fun invitesPush(me: Me, on: AppMinistry): Boolean {
        if (me.worship()) return false
        return when (on) {
            AppMinistry.Jovenes -> me.jovenes()
            AppMinistry.Kids -> me.kidsMember() && !me.jovenes()
            AppMinistry.Worship -> false
        }
    }
}

/** The menu's words: «Alabanza · 2 avisos». */
object MinistryCopy {
    const val MENU_TITLE = "Ministerio"

    /**
     * «Alabanza · 2 avisos · 3 propuestas», «Alabanza · 3 propuestas», «Alabanza · 1 aviso», or «Alabanza» (the iPhone's
     * `MinistrySwitch.row`): each count with its own word, a part at zero left out, so a number never mixes the two.
     */
    fun row(ministry: AppMinistry, unread: Int, proposals: Int = 0): String = buildList {
        add(ministry.label)
        if (unread > 0) add(if (unread == 1) "1 aviso" else "$unread avisos")
        if (proposals > 0) add(if (proposals == 1) "1 propuesta" else "$proposals propuestas")
    }.joinToString(" · ")

    /** Proposals still to review per ministry: Alabanza's, for someone who reviews them; none is an empty map. */
    fun proposals(reviews: Boolean, pending: Int): Map<AppMinistry, Int> =
        if (reviews && pending > 0) mapOf(AppMinistry.Worship to pending) else emptyMap()
}

/** The ministry showing, kept per person across launches (the iPhone's `main.ministry.<id>`). */
class MinistryChoice(private val memory: KeyValueStore) {
    fun stored(memberId: String): String? = memory[KEY + memberId]

    fun keep(memberId: String, ministry: AppMinistry) {
        memory[KEY + memberId] = ministry.wire
    }

    private companion object {
        const val KEY = "main.ministry."
    }
}

/** «4 domingos publicados · Te toca el 14»: the count, and the reader's next Sunday when there is one. */
object KidsLede {
    fun count(body: KidsMemberBody): String? {
        val n = body.sundays.size
        if (n == 0) return null
        return if (n == 1) "1 domingo publicado" else "$n domingos publicados"
    }

    fun turn(body: KidsMemberBody): String? =
        body.sundays.firstOrNull { it.mine.isNotEmpty() }?.date?.takeLast(2)?.toIntOrNull()?.let { "Te toca el $it" }
}

object KidsPageCopy {
    const val TITLE = "Oasis Kids"
    const val NO_SUNDAYS = "Aún no hay domingos publicados"
    const val FAILED = "No pudimos leer los domingos en este momento. Intenta de nuevo más tarde."
    const val UNAVAILABLE = "Oasis Kids ya no está disponible para tu cuenta."
    const val RELOAD_FAILED = "No pudimos actualizar los domingos."
}
