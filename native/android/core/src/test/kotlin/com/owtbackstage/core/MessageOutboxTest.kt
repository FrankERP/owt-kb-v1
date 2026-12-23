package com.owtbackstage.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// The iPhone's MessageOutboxTests.swift case for case: a message is in the chat at once, sends go one at a time, and a
// lost answer is never sent again before the thread has been read.

class MessageOutboxTest {
    private fun message(key: String, body: String, mine: Boolean = true) =
        ThreadMessage(key = key, authorName = "A", authorRole = "admin", kind = null, body = body, at = null, editedAt = null, mine = mine)

    private val before = listOf(message("old", "Hola"))
    private val posted = ProposalMessageOutcome.Posted(ProposalMessageResponse())
    private val q = MessageOutbox.Item.State.Queued

    @Test fun aMessageIsInTheChatAtOnceAndSendsOneAtATime() {
        val box = MessageOutbox()
        val a = box.enqueue("Uno", before)
        val b = box.enqueue("Dos", before)
        assertEquals(listOf(q, q), box.items.map { it.state })
        assertEquals(a, box.next?.id)
        box.markSending(a)
        assertNull("the second waits for the first", box.next)
        box.resolve(a, posted, null)
        assertEquals(b, box.next?.id)
    }

    @Test fun aSentMessageLeavesWhenTheThreadShowsItAndKeepsItsMark() {
        val box = MessageOutbox()
        val a = box.enqueue("Hola", before)
        box.markSending(a)
        box.resolve(a, posted, before + message("new", "Hola"))
        assertTrue(box.items.isEmpty())
        assertEquals("the same text already in the thread is not this message", setOf("new"), box.sentKeys)
    }

    @Test fun aSentMessageStaysAsSentUntilTheThreadShowsIt() {
        val box = MessageOutbox()
        val a = box.enqueue("Uno", before)
        box.markSending(a)
        box.resolve(a, posted, null)
        assertEquals(MessageOutbox.Item.State.Sent, box.items.first().state)
        box.reconcile(before + message("k1", "Uno"))
        assertTrue(box.items.isEmpty())
    }

    @Test fun aLostAnswerIsCheckedBeforeAnythingElse() {
        val box = MessageOutbox()
        val a = box.enqueue("Uno", before)
        val b = box.enqueue("Dos", before)
        box.markSending(a)
        box.resolve(a, ProposalMessageOutcome.Failed, null)
        assertEquals(MessageOutbox.Item.State.Checking, box.items.first().state)
        assertNull(box.next)
        box.checked(a, before + message("k1", "Uno"))
        assertEquals(listOf(b), box.items.map { it.id })
        assertEquals(setOf("k1"), box.sentKeys)
    }

    @Test fun onlyAMessageProvablyNotThereCanBeSentAgain() {
        val box = MessageOutbox()
        val a = box.enqueue("Uno", before)
        box.markSending(a)
        box.resolve(a, ProposalMessageOutcome.Failed, null)
        box.retry(a)
        assertEquals(MessageOutbox.Item.State.Checking, box.items.first().state)
        assertTrue("one read that misses it is not proof", box.checked(a, before))
        assertEquals(MessageOutbox.Item.State.Checking, box.items.first().state)
        box.retry(a)
        assertEquals(MessageOutbox.Item.State.Checking, box.items.first().state)
        assertFalse(box.checked(a, before))
        assertEquals(MessageOutbox.Item.State.NotDelivered, box.items.first().state)
        box.retry(a)
        assertEquals(q, box.items.first().state)
    }

    @Test fun aThreadThatCannotBeReadLeavesItUnconfirmed() {
        val box = MessageOutbox()
        val a = box.enqueue("Uno", before)
        box.markSending(a)
        box.resolve(a, ProposalMessageOutcome.Failed, null)
        box.checked(a, null)
        assertEquals(MessageOutbox.Item.State.Unconfirmed, box.items.first().state)
        box.retry(a)
        assertEquals("unknown is not «not there»", MessageOutbox.Item.State.Unconfirmed, box.items.first().state)
        box.recheck(a)
        assertEquals(MessageOutbox.Item.State.Checking, box.items.first().state)
        box.reconcile(before + message("k1", "Uno"))
        assertTrue(box.items.isEmpty())
    }

    @Test fun aRefusalSaysWhyAndIsNeverResent() {
        val box = MessageOutbox()
        val a = box.enqueue("Uno", before)
        box.markSending(a)
        box.resolve(a, ProposalMessageOutcome.Closed, null)
        assertEquals(MessageOutbox.Item.State.Refused("La conversación de este servicio ya cerró."), box.items.first().state)
        box.retry(a)
        assertNull(box.next)
        assertEquals("«Editar» gets the text back", "Uno", box.remove(a))
        assertTrue(box.items.isEmpty())
    }

    @Test fun aMessageTheScreenCouldNotSendWaitsInLine() {
        val box = MessageOutbox()
        val a = box.enqueue("Uno", before)
        box.markSending(a)
        box.resolve(a, ProposalMessageOutcome.NotSent, null)
        assertEquals(a, box.next?.id)
    }

    @Test fun aMessageOnItsWayCannotBeRemoved() {
        val box = MessageOutbox()
        val a = box.enqueue("Uno", before)
        box.markSending(a)
        assertNull(box.remove(a))
        assertEquals(1, box.items.size)
    }

    @Test fun twoMessagesWithTheSameTextClaimTwoKeys() {
        val box = MessageOutbox()
        val a = box.enqueue("Sí", before)
        val b = box.enqueue("Sí", before)
        box.markSending(a)
        box.resolve(a, posted, before + message("k1", "Sí"))
        assertEquals(listOf(b), box.items.map { it.id })
        box.markSending(b)
        box.resolve(b, posted, before + message("k1", "Sí"))
        assertEquals("k1 is the first one's", MessageOutbox.Item.State.Sent, box.items.first().state)
        box.reconcile(before + message("k1", "Sí") + message("k2", "Sí"))
        assertTrue(box.items.isEmpty())
        assertEquals(setOf("k1", "k2"), box.sentKeys)
    }

    @Test fun someoneElsesMessageWithTheSameTextIsNotMine() {
        val box = MessageOutbox()
        val a = box.enqueue("Ok", before)
        box.markSending(a)
        box.resolve(a, ProposalMessageOutcome.Failed, null)
        val others = before + message("k1", "Ok", mine = false)
        box.checked(a, others)
        box.checked(a, others)
        assertEquals(MessageOutbox.Item.State.NotDelivered, box.items.first().state)
    }

    @Test fun aMessageIsKeptAndSentTrimmed() {
        val box = MessageOutbox()
        box.enqueue("  Listo \n", before)
        assertEquals("Listo", box.items.first().body)
    }

    @Test fun aLandedMessageWithOuterSpacesIsRecognisedAfterALostAnswer() {
        val box = MessageOutbox()
        val a = box.enqueue("Listo ", before)
        box.markSending(a)
        box.resolve(a, ProposalMessageOutcome.Failed, null)
        box.checked(a, before + message("k1", "Listo"))
        assertTrue(box.items.isEmpty())
    }

    @Test fun aPostedMessageWithOuterSpacesLeavesTheOutbox() {
        val box = MessageOutbox()
        val a = box.enqueue("Gracias\n", before)
        box.markSending(a)
        box.resolve(a, posted, before + message("k1", "Gracias"))
        assertTrue(box.items.isEmpty())
    }

    @Test fun thePostedMessageClaimsItsKeyBeforeAnEarlierUnconfirmedTwin() {
        val box = MessageOutbox()
        val a = box.enqueue("Sí", before)
        box.markSending(a)
        box.resolve(a, ProposalMessageOutcome.Failed, null)
        box.checked(a, null)
        assertEquals(MessageOutbox.Item.State.Unconfirmed, box.items.first().state)
        val b = box.enqueue("Sí", before)
        box.markSending(b)
        box.resolve(b, posted, before + message("k2", "Sí"))
        assertEquals(listOf(a), box.items.map { it.id })
    }

    @Test fun aRecheckStartsCountingAgain() {
        val box = MessageOutbox()
        val a = box.enqueue("Uno", before)
        box.markSending(a)
        box.resolve(a, ProposalMessageOutcome.Failed, null)
        box.checked(a, before)
        box.checked(a, null)
        box.recheck(a)
        assertTrue("a fresh check needs its own two misses", box.checked(a, before))
    }

    @Test fun aMessageCalledNotSentThatLandsLateLeavesWithTheNextThread() {
        val box = MessageOutbox()
        val a = box.enqueue("Uno", before)
        box.markSending(a)
        box.resolve(a, ProposalMessageOutcome.Failed, null)
        box.checked(a, before)
        box.checked(a, before)
        assertEquals(MessageOutbox.Item.State.NotDelivered, box.items.first().state)
        box.reconcile(before + message("k1", "Uno"))
        assertTrue(box.items.isEmpty())
        assertEquals(setOf("k1"), box.sentKeys)
    }

    @Test fun aConfirmedMessageClaimsItsKeyBeforeAnEarlierTwinCalledNotSent() {
        val box = MessageOutbox()
        val a = box.enqueue("Ok", before)
        box.markSending(a)
        box.resolve(a, ProposalMessageOutcome.Failed, null)
        box.checked(a, before)
        box.checked(a, before)
        val b = box.enqueue("Ok", before)
        box.markSending(b)
        box.resolve(b, posted, null)
        box.reconcile(before + message("k1", "Ok"))
        assertEquals(listOf(a), box.items.map { it.id })
        assertEquals(MessageOutbox.Item.State.NotDelivered, box.items.first().state)
    }

    @Test fun aByteOrderMarkIsTrimmedAsTheServerDoes() {
        val box = MessageOutbox()
        val a = box.enqueue("\uFEFFListo\uFEFF", before)
        assertEquals("Listo", box.items.first().body)
        box.markSending(a)
        box.resolve(a, ProposalMessageOutcome.Failed, null)
        box.checked(a, before + message("k1", "Listo"))
        assertTrue(box.items.isEmpty())
    }

    @Test fun aWaitingMessageNeverGoesOnceTheConversationCloses() {
        val box = MessageOutbox()
        val a = box.enqueue("Uno", before)
        val b = box.enqueue("Dos", before)
        box.markSending(a)
        box.strand()
        assertEquals(listOf(MessageOutbox.Item.State.Sending, MessageOutbox.Item.State.Refused(MessageOutbox.STRANDED_REASON)), box.items.map { it.state })
        box.resolve(a, posted, null)
        assertNull(box.next)
        box.retry(b)
        assertNull(box.next)
        assertEquals("Dos", box.remove(b))
    }

    @Test fun theOutboxNamesTheServiceOnTheServiceSheet() {
        val outbox = MessageOutbox()
        val id = outbox.enqueue("Hola", emptyList())
        outbox.markSending(id)
        assertTrue(outbox.inFlight)
        assertTrue(outbox.unsettled)
        outbox.resolve(id, ProposalMessageOutcome.Forbidden, null, MessageOutbox.Words.Service)
        assertEquals(MessageOutbox.Item.State.Refused("Ya no puedes escribir en este servicio."), outbox.items.first().state)
        assertFalse(outbox.inFlight)
        assertFalse(outbox.unsettled)
        val proposal = MessageOutbox()
        val other = proposal.enqueue("Hola", emptyList())
        proposal.resolve(other, ProposalMessageOutcome.Forbidden, null)
        assertEquals(MessageOutbox.Item.State.Refused("Ya no puedes escribir en esta propuesta."), proposal.items.first().state)
    }

    @Test fun anUnconfirmedMessageKeepsTheSheetOpen() {
        val outbox = MessageOutbox()
        val id = outbox.enqueue("Hola", emptyList())
        outbox.markSending(id)
        outbox.resolve(id, ProposalMessageOutcome.Failed, null)
        assertTrue(outbox.inFlight)
        outbox.checked(id, null)
        assertFalse(outbox.inFlight)
        assertTrue(outbox.unsettled)
    }

    @Test fun theBubblesWordsAndButtons() {
        assertEquals("Enviando…", ConversationCopy.status(q))
        assertEquals("Confirmando si llegó…", ConversationCopy.status(MessageOutbox.Item.State.Checking))
        assertEquals(
            listOf(ConversationCopy.Action.Remove to false, ConversationCopy.Action.Edit to false, ConversationCopy.Action.Retry to true),
            ConversationCopy.actions(MessageOutbox.Item.State.NotDelivered, canWrite = true),
        )
        assertEquals(listOf(ConversationCopy.Action.Remove to true), ConversationCopy.actions(MessageOutbox.Item.State.Refused("x"), canWrite = false))
        assertEquals(listOf(ConversationCopy.Action.Remove to false, ConversationCopy.Action.Recheck to true), ConversationCopy.actions(MessageOutbox.Item.State.Unconfirmed, false))
        assertTrue(ConversationCopy.actions(MessageOutbox.Item.State.Sent, true).isEmpty())
        assertFalse(ConversationCopy.canSend(true, "  \n"))
        assertTrue(ConversationCopy.canSend(true, "Hola"))
        assertFalse(ConversationCopy.canSend(false, "Hola"))
        assertEquals("Un mensaje puede tener hasta 4000 caracteres.", ConversationCopy.composerHint("x".repeat(4001), "hint"))
    }

    @Test fun aSnapshotDoesNotMoveWithTheOutbox() {
        val box = MessageOutbox()
        box.enqueue("Uno", before)
        val shown = box.copy()
        box.markSending(box.items.first().id)
        assertEquals(q, shown.items.first().state)
    }
}
