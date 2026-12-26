package com.owtbackstage.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The same cases as the iPhone's `testTheNextStepIsTheFirstThatApplies`. */
class AdminNextStepTest {
    private fun step(
        today: String,
        drafts: List<String>? = emptyList(),
        proposals: List<AdminProposal>? = emptyList(),
        services: List<String>? = emptyList(),
    ) = AdminNextStep.of(
        today,
        drafts?.map { DraftService(id = it, kind = ServiceKind.Sunday, date = it, title = "Domingo") },
        proposals,
        services?.map { AppService(id = it, date = it, title = "Domingo") },
    )

    private fun proposal(id: String, date: String, status: String = "pending") =
        AdminProposal(id = id, rev = "r", status = status, service = AdminProposal.Service(ServiceKind.Sunday, date, "Domingo"))

    private val waiting = listOf(proposal("b", "2099-01-18"), proposal("a", "2099-01-11"), proposal("c", "2099-01-04", "approved"))

    @Test
    fun draftsOfTheNextTwoWeeksComeFirst() {
        // Fourteen days ahead count, the fifteenth does not, and neither does one that has passed.
        assertEquals(
            AdminNextStep.Publish(2, listOf("enero")),
            step("2099-01-01", drafts = listOf("2098-12-31", "2099-01-04", "2099-01-15", "2099-01-16"), proposals = waiting),
        )
        assertEquals("Faltan por publicar 2 servicios de enero y febrero", step("2099-01-25", drafts = listOf("2099-02-01", "2099-01-25"))?.sentence)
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
        assertEquals(AdminNextStep.Plan("Enero"), step("2099-12-15"))
        assertEquals("Enero todavía no tiene servicios", step("2099-12-15")?.sentence)
        assertEquals(AdminNextStep.Done, step("2099-12-14"))
        assertEquals(AdminNextStep.Done, step("2099-12-15", services = listOf("2100-01-03")))
        assertEquals(AdminNextStep.Done, step("2099-12-15", drafts = listOf("2100-01-31")))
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
