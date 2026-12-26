package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same cases as the iPhone's `testTheNextStepIsTheFirstThatApplies`. */
class AdminNextStepTest {
    private fun step(
        today: String,
        drafts: List<String>? = emptyList(),
        proposals: List<AdminProposal>? = emptyList(),
        services: List<String>? = emptyList(),
        clear: Boolean = true,
    ) = AdminNextStep.of(
        today,
        drafts?.map { DraftService(id = it, kind = ServiceKind.Sunday, date = it, title = "Domingo") },
        proposals,
        services?.map { AppService(id = it, date = it, title = "Domingo") },
        clear,
    )

    private fun proposal(id: String, date: String, status: String = "pending") =
        AdminProposal(id = id, rev = "r", status = status, service = AdminProposal.Service(ServiceKind.Sunday, date, "Domingo"))

    private val waiting = listOf(proposal("b", "2099-01-18"), proposal("a", "2099-01-11"), proposal("c", "2099-01-04", "approved"))

    /** The two weeks say when to speak; what it counts is what its button opens: every draft of that month. */
    @Test
    fun aDraftInTheNextTwoWeeksComesFirstAndCountsItsWholeMonth() {
        assertEquals(
            AdminNextStep.Publish(4, listOf("enero")),
            step("2099-01-02", drafts = listOf("2098-12-31", "2099-01-01", "2099-01-04", "2099-01-11", "2099-01-18", "2099-01-25", "2099-02-01"), proposals = waiting),
        )
        // Fourteen days ahead speaks, the fifteenth does not.
        assertEquals("Falta por publicar 1 servicio de enero", step("2099-01-01", drafts = listOf("2099-01-15"))?.sentence)
        assertNull(step("2099-01-01", drafts = listOf("2099-01-16")))
        assertEquals("Faltan por publicar 3 servicios de enero y febrero", step("2099-01-25", drafts = listOf("2099-02-01", "2099-01-25", "2099-02-22"))?.sentence)
        assertEquals("Faltan por publicar 2 servicios de diciembre y enero", step("2099-12-27", drafts = listOf("2100-01-03", "2099-12-27"))?.sentence)
        assertEquals("Falta por publicar 1 servicio de febrero", step("2099-01-25", drafts = listOf("2099-02-01"))?.sentence)
    }

    @Test
    fun thenTheProposalsWaitingOnTheOneThatServesFirst() {
        val step = step("2099-01-01", drafts = listOf("2099-01-16"), proposals = waiting)
        assertEquals(AdminNextStep.Review(2, "a"), step)
        assertEquals("2 propuestas esperan tu revisión", step?.sentence)
        assertEquals("1 propuesta espera tu revisión", AdminNextStep.Review(1, "a").sentence)
    }

    /** From the 15th on; one draft or one service there is a month already begun. */
    @Test
    fun thenAnEmptyNextMonth() {
        assertEquals(AdminNextStep.Plan("2100-01"), step("2099-12-15"))
        assertEquals("Enero todavía no tiene servicios", step("2099-12-15")?.sentence)
        assertEquals("Planear enero", step("2099-12-15")?.action)
        assertEquals(AdminNextStep.Done, step("2099-12-14"))
        assertEquals(AdminNextStep.Done, step("2099-12-15", services = listOf("2100-01-03")))
        assertNull("a draft far away is not «Todo al día»", step("2099-12-15", drafts = listOf("2100-01-31")))
        assertNull("nor is what the same screen flags", step("2099-12-14", clear = false))
    }

    private fun clear(pending: Boolean = false, load: IntegrityLoad? = IntegrityLoad.Loaded(IntegrityAnswer(clean = true, summary = "Todo en orden")), stale: Boolean = false, at: Long = 0) =
        AdminOptionsCopy.clear(pending, ServiceIntegrityStore.State(load, readAt = 0, stale = stale), at)

    @Test
    fun theOptionsAreClearOnlyWhenTheyWereCheckedAndAreClean() {
        assertTrue(clear())
        assertFalse("«Creación sin terminar»", clear(pending = true))
        assertFalse("«Datos de servicios con avisos»", clear(load = IntegrityLoad.Loaded(IntegrityAnswer(clean = false, summary = "1 aviso"))))
        assertFalse("«Revisando…»", clear(load = null))
        assertFalse("«No se pudo revisar»", clear(load = IntegrityLoad.Failed) || clear(stale = true))
        assertFalse(clear(at = AdminNextStep.FRESH_MILLIS + 1))
    }

    /** The tab's stores, both read at 0, and the services too. */
    private fun from(
        now: Long,
        drafts: DraftServicesState = DraftServicesState(AdminRead.Loaded(emptyList()), readAt = 0),
        proposals: AdminProposalsState = AdminProposalsState(AdminProposalsLoad.Loaded(waiting), readAt = 0),
        servicesReadAt: Long? = 0,
    ) = AdminNextStep.from(now, "2099-01-01", drafts, proposals, emptyList(), servicesReadAt, clear = true)

    @Test
    fun aReadOfMoreThanTenMinutesSaysNothing() {
        val answered = AdminProposalsState(AdminProposalsLoad.Loaded(emptyList()), readAt = 0)
        val last = AdminNextStep.FRESH_MILLIS
        assertEquals(AdminNextStep.Review(2, "a"), from(last))
        assertNull(from(last + 1))
        assertEquals("a read that landed after the clock's last minute", AdminNextStep.Review(2, "a"), from(-30_000))
        assertNull(from(0, proposals = answered.copy(readAt = null)))
        assertNull(from(0, drafts = DraftServicesState(AdminRead.Loaded(emptyList()), readAt = null)))
        assertEquals(AdminNextStep.Done, from(0, proposals = answered))
        assertNull("the phone's kept services", from(0, proposals = answered, servicesReadAt = null))
        assertNull("a publish the drafts have not seen", from(0, drafts = DraftServicesState(AdminRead.Loaded(emptyList()), publicationChanges = 1, readAt = 0)))
    }

    @Test
    fun theTabReadsAgainWhatIsOldAndAPushReadsItWhatever() = runBlocking {
        var now = 0L
        val lists = ArrayDeque<AdminRead<List<AdminProposal>>>()
        val proposals = AdminProposalsStore(
            AdminProposalsStore.Calls(
                list = { lists.removeFirst() },
                history = { AdminRead.Loaded(emptyList()) },
                decide = { _, _ -> ProposalDecisionOutcome.Failed },
                postMessage = { _, _ -> ProposalMessageOutcome.Failed },
            ),
        ) { now }
        var draftReads = 0
        val drafts = DraftServicesStore(DraftServicesStore.Calls(list = { draftReads++; AdminRead.Loaded(emptyList()) })) { now }
        suspend fun visit() {
            proposals.loadIfStale()
            drafts.loadIfStale()
        }
        fun step() = from(now, drafts.state.value, proposals.state.value)

        repeat(2) { lists.add(AdminRead.Loaded(waiting)) }
        visit()
        now += AdminNextStep.FRESH_MILLIS
        visit()
        assertEquals("still fresh", listOf(1, 1), listOf(lists.size, draftReads))
        now += 1
        assertNull(step())
        visit()
        assertEquals(listOf(0, 2), listOf(lists.size, draftReads))
        assertEquals(AdminNextStep.Review(2, "a"), step())
        // Read a moment ago, but the push knows something newer. It fails: still nothing, and the next visit tries again.
        lists.add(AdminRead.Failed(AppController.NO_CONNECTION))
        proposals.loadAgain()
        assertNull(step())
        lists.add(AdminRead.Loaded(waiting.drop(1)))
        visit()
        assertEquals(AdminNextStep.Review(1, "a"), step())
    }

    @Test
    fun nothingIsSaidOfWhatNobodyRead() {
        assertNull(step("2099-12-01", drafts = null))
        assertNull(step("2099-12-01", proposals = null))
        assertNull(step("2099-12-01", services = null))
        // What is known to be missing is said all the same.
        assertEquals(AdminNextStep.Review(2, "a"), step("2099-01-01", proposals = waiting, services = null))
        assertNull(AdminNextStep.Done.action)
    }
}
