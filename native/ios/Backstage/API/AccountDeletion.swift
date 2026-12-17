import Foundation

// «Eliminar mi cuenta» (AD1, docs/superpowers/specs/2026-12-15-account-deletion-design.md D5): Perfil → Seguridad.
// The explanation screen sends nothing; only the alert's «Eliminar» sends the one POST. Just before it the app sets
// the «delete sent» mark beside the tokens (`SessionAuthority.markDeleteSent`), so whatever ends the session next
// reads as the deletion.

enum AccountDeletionCopy {
    static let row = "Eliminar mi cuenta"
    static let title = "Eliminar mi cuenta"
    /// What goes and what stays (D5 step 1, P7). Every clause is checked against the server's D3.
    static let explanation = "Se borran tu nombre, correo, foto, contraseña, tu lista de fechas en que no puedes y tus notas, tus preferencias y lecturas de avisos y tu actividad, y se cierran tus sesiones. Se quedan, con tu nombre cambiado a «Exmiembro»: los servicios en los que participaste o en los que estás asignado, los mensajes y propuestas que escribiste en ellos, y los registros de turnos del equipo (los meses pasados, este mes y los ya planeados), con los días que marcaste que no podías. Los avisos que ya se enviaron pueden seguir mostrando tu nombre hasta que se borren solos. Si tienes servicios próximos, avísale a tu líder. Esto no se puede deshacer."
    static let button = "Eliminar mi cuenta"
    static let retry = "Reintentar"
    static let alertTitle = "¿Eliminar tu cuenta?"
    static let alertMessage = "No se puede deshacer."
    static let alertConfirm = "Eliminar"
    static let alertCancel = "Cancelar"
    static let reauth = "Por seguridad, vuelve a entrar para eliminar tu cuenta."
    /// The sign-in screen's one line once the account is gone.
    static let signedOut = "Tu cuenta se eliminó."
    /// A refusal that came without its own line.
    static let notDeleted = "No se eliminó tu cuenta. Intenta de nuevo."
    /// A 503 that came without its own line.
    static let unavailable = "Backstage no responde en este momento. Intenta de nuevo en un rato."
    /// No answer: it may have landed. If it did, the next call signs out with «Tu cuenta se eliminó.».
    static let noAnswer = "No hubo respuesta. Revisa tu conexión e intenta de nuevo."
}

/// The answer of `POST /api/app/v1/me/delete-account` (D2).
enum AccountDeletion: Equatable, Sendable {
    /// 2xx `{ ok: true }`: the account is anonymized and disabled. The app signs out with «Tu cuenta se eliminó.».
    case deleted
    /// 403 `reauth_required`: nothing was written. «Volver a entrar», then the alert again (D5 step 3).
    case reauthRequired
    /// 400, 403 `super_admin`, 409 `changed` (any 4xx): the server's own line. Nothing was written.
    case refused(String)
    /// 503 `unavailable`: the server's line, with «Reintentar». Nothing was written.
    case unavailable(String)
    /// No answer, or a server error: it may have landed, so the mark stays.
    case failed

    /// A definite «no»: nothing was deleted, so the «delete sent» mark goes (D5 step 4).
    var refusedForSure: Bool {
        switch self {
        case .reauthRequired, .refused, .unavailable: true
        case .deleted, .failed: false
        }
    }

    private struct ErrorBody: Decodable {
        let error: String?
        let code: String?
    }

    static func from(status: Int, data: Data) -> AccountDeletion {
        if (200..<300).contains(status) { return .deleted }
        let body = try? JSONDecoder().decode(ErrorBody.self, from: data)
        let trimmed = body?.error?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let line: String? = trimmed.isEmpty ? nil : trimmed
        if status == 403, body?.code == "reauth_required" { return .reauthRequired }
        if status == 503 { return .unavailable(line ?? AccountDeletionCopy.unavailable) }
        if (400..<500).contains(status) { return .refused(line ?? AccountDeletionCopy.notDeleted) }
        return .failed
    }
}

/// The explanation screen's state, held by `ProfileStore` (D5 steps 1 to 3).
struct AccountDeletionState: Equatable {
    /// The alert «¿Eliminar tu cuenta?» is up.
    var confirming = false
    var sending = false
    /// 403 `reauth_required`: «Volver a entrar» is offered.
    var needsReauth = false
    /// The server's refusal, or why there was no answer.
    var line: String?
    /// 503 or no answer: the button reads «Reintentar» and opens the alert again.
    var offersRetry = false
}

extension APIClient {
    static let deleteAccountPath = "/api/app/v1/me/delete-account"

    /// The one POST (D2). `send` repeats it only after a `401`, which the door's guard answers before the body is
    /// read, so the repeat never deletes twice. The answer decides the «delete sent» mark, never `send` (it keeps it).
    func deleteAccount() async throws -> AccountDeletion {
        let body = try JSONEncoder().encode(["confirm": "delete-account"])
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.deleteAccountPath, method: "POST", body: body, timeout: 75, keepsDeleteMark: true)
        } catch APIError.session(.network) {
            return .failed
        }
        return AccountDeletion.from(status: status, data: data)
    }
}
