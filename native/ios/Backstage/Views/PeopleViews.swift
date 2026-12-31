import PhotosUI
import SwiftUI

// «Personas» (ADR-0091 N-PE1; spec `docs/superpowers/specs/2026-12-10-native-people-design.md` D13, D14):
// the web's `/super-admin` people list, for the super-admin. The rules and words are `People.swift`; the
// list lives in memory only (it carries emails, A8). Every write answers in its own sheet; a write whose
// outcome is unknown is never repeated, and the list is read again.

// MARK: The Admin entry

struct PeopleEntry: View {
    let open: () -> Void

    var body: some View {
        let _ = Fluidez.hit("PeopleEntry")
        Button(action: open) {
            AdminEntryRow(icon: "person.2", tint: BS.accent, title: PeopleCopy.title, subtitle: PeopleCopy.entrySubtitle)
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .combine)
    }
}

// MARK: The list's state

/// The read and what the sheets change, shared by the screen and its sheets.
@MainActor
@Observable
final class PeopleController {
    /// nil while the first read is in flight.
    var load: PeopleLoad?

    var read: PeopleRead? {
        if case .loaded(let read) = load { return read }
        return nil
    }

    func person(_ token: String) -> TeamPerson? { read?.people.first { $0.token == token } }

    /// One read. A failure after a list was shown keeps that list and says so (the app's banner), never an
    /// empty list (D14). True when a read landed.
    @discardableResult
    func reload(_ model: AppModel) async -> Bool {
        let answer = await model.people()
        if case .loaded = answer {
            withAnimation(Motion.fade) { load = answer }
            return true
        }
        if read != nil {
            model.banner = PeopleCopy.failed
            return false
        }
        load = answer
        return false
    }

    /// A write's answer, shown at once (the read after it confirms).
    func adopt(_ person: TeamPerson) {
        guard let read else { return }
        var people = read.people.filter { $0.token != person.token }
        people.append(person)
        load = .loaded(PeopleRead(people: people, options: read.options))
    }

    func drop(_ token: String) {
        guard let read else { return }
        load = .loaded(PeopleRead(people: read.people.filter { $0.token != token }, options: read.options))
    }
}

private struct OpenedPerson: Identifiable {
    let id: String
}

// MARK: The screen

/// A new screen (and a fresh read) per visit; pull to refresh reads again.
struct PeopleScreen: View {
    @Environment(AppModel.self) private var model
    @State private var controller = PeopleController()
    @State private var scope: PeopleScope = .ministry(PeopleList.worship)
    @State private var filters = PeopleFilters()
    @State private var query = ""
    @State private var opened: OpenedPerson?
    @State private var adding = false
    @State private var showFilters = false

    var body: some View {
        let _ = Fluidez.hit("PeopleScreen")
        ScrollView {
            content
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
        }
        .scrollDismissesKeyboard(.immediately)
        .background(BS.base.ignoresSafeArea())
        .navigationTitle(PeopleCopy.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .toolbar {
            if controller.read != nil {
                ToolbarItem(placement: .primaryAction) {
                    Button { adding = true } label: { Image(systemName: "plus") }
                        .accessibilityLabel("Agregar miembro")
                }
            }
        }
        .refreshable {
            _ = await controller.reload(model)
        }
        .task {
            if controller.load == nil { await controller.reload(model) }
        }
        .sheet(item: $opened) { open in
            if let options = controller.read?.options {
                PersonSheet(controller: controller, token: open.id, options: options)
            }
        }
        .sheet(isPresented: $adding) {
            if let options = controller.read?.options {
                PersonFormSheet(original: nil, options: options, controller: controller) { model.toast = .good($0) }
            }
        }
        .sheet(isPresented: $showFilters) {
            if let read = controller.read {
                PeopleFiltersSheet(filters: $filters, options: read.options) { candidate in
                    PeopleList.shown(read.people, scope: scope, filters: candidate, query: query).count
                }
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        VStack(alignment: .leading, spacing: 16) {
            header
            switch controller.load {
            case .none:
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            case .forbidden:
                QuietState(PeopleCopy.forbidden, .closed)
            case .failed:
                QuietState(PeopleCopy.failed, .failed, action: PeopleCopy.retry) { Task { await controller.reload(model) } }
            case .loaded(let read):
                list(read)
            }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("SUPER ADMIN")
                .font(.bsLabel(11))
                .tracking(11 * 0.22)
                .foregroundStyle(BS.sheetTitle)
            Text(PeopleCopy.title.uppercased())
                .font(.bsDisplay(28))
                .tracking(0.56)
                .foregroundStyle(BS.ink)
            if let read = controller.read {
                Text(PeopleCopy.people(read.people.count))
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkDim)
                    .monospacedDigit()
                    .contentTransition(.numericText())
            }
        }
        .padding(.top, 8)
    }

    @ViewBuilder
    private func list(_ read: PeopleRead) -> some View {
        let scopes = PeopleList.scopes(read.people, options: read.options)
        BrandSegments(
            segments: scopes.map { BrandSegments<PeopleScope>.Segment(value: $0.scope, label: $0.label, count: $0.count) },
            selection: $scope
        )
        HStack(alignment: .center, spacing: 10) {
            SearchLine(query: $query, prompt: PeopleCopy.searchPrompt)
            LibraryFiltersPill(count: filters.count) { showFilters = true }
        }
        let shown = PeopleList.shown(read.people, scope: scope, filters: filters, query: query)
        let searching = !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if shown.isEmpty {
            QuietState(searching ? PeopleCopy.emptyFor(query.trimmingCharacters(in: .whitespacesAndNewlines)) : PeopleCopy.empty, .noMatch)
        } else if searching {
            rows(shown, options: read.options)
        } else {
            ForEach(PeopleList.byLetter(shown)) { group in
                VStack(alignment: .leading, spacing: 8) {
                    SheetTitle(text: group.letter, hairline: true, count: group.people.count)
                    rows(group.people, options: read.options)
                }
            }
        }
        legend
    }

    private func rows(_ people: [TeamPerson], options: PeopleOptions) -> some View {
        LazyVStack(spacing: 0) {
            ForEach(Array(people.enumerated()), id: \.element.id) { index, person in
                if index > 0 {
                    Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1).padding(.leading, 70)
                }
                PersonRow(person: person, options: options) { opened = OpenedPerson(id: person.token) }
            }
        }
        .cardSurface()
    }

    private var legend: some View {
        HStack(spacing: 14) {
            PasswordDot(on: true)
            Text(PeopleCopy.withPassword)
            PasswordDot(on: false)
            Text(PeopleCopy.ssoOnly)
        }
        .font(.bsBody(13))
        .foregroundStyle(BS.inkDim)
        .padding(.top, 4)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Punto verde: con contraseña. Punto gris: solo SSO.")
    }
}

/// The password state as a dot: green with one, grey for Google/Microsoft sign-in only.
private struct PasswordDot: View {
    let on: Bool
    var body: some View {
        let _ = Fluidez.hit("PasswordDot")
        Circle()
            .fill(on ? BS.positive : BS.inkDim.opacity(0.45))
            .frame(width: 8, height: 8)
    }
}

// MARK: A row

struct PersonRow: View {
    let person: TeamPerson
    let options: PeopleOptions
    let open: () -> Void

    var body: some View {
        let _ = Fluidez.hit("PersonRow")
        Button(action: open) {
            HStack(spacing: 12) {
                FaceView(name: person.shownName, photo: person.photoUrl, size: 44)
                    .opacity(person.disabled ? 0.55 : 1)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(person.shownName)
                            .font(.bsBody(17, .semibold))
                            .foregroundStyle(BS.ink)
                            .lineLimit(1)
                        if person.alias != nil {
                            Text(person.name)
                                .font(.bsBody(13))
                                .foregroundStyle(BS.inkDim)
                                .lineLimit(1)
                        }
                    }
                    let facts = PeopleList.facts(person, options: options)
                    if !facts.isEmpty {
                        Text(facts)
                            .font(.bsBody(14))
                            .foregroundStyle(BS.inkMuted)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 8)
                if let status = PeopleList.status(person, options: options) {
                    Text(status)
                        .font(.bsBody(13, person.disabled ? .semibold : .regular))
                        .foregroundStyle(person.disabled ? BS.negative : BS.inkMuted)
                        .lineLimit(1)
                        .fixedSize()
                }
                PasswordDot(on: person.hasPassword)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BS.inkDim)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 11)
            .frame(minHeight: 64)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityElement(children: .combine)
        .accessibilityValue(person.hasPassword ? PeopleCopy.withPassword : PeopleCopy.ssoOnly)
        .accessibilityHint("Abre la persona")
    }
}

// MARK: Filtros

struct PeopleFiltersSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var filters: PeopleFilters
    let options: PeopleOptions
    let count: (PeopleFilters) -> Int

    var body: some View {
        let _ = Fluidez.hit("PeopleFiltersSheet")
        let shown = count(filters)
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 30) {
                    VStack(alignment: .leading, spacing: 12) {
                        SheetTitle(text: "Tipo", hairline: true)
                        BrandSegments(segments: choices(options.types), selection: $filters.type)
                    }
                    VStack(alignment: .leading, spacing: 12) {
                        SheetTitle(text: "Rol", hairline: true)
                        BrandSegments(segments: choices(options.roles.map { PeopleChoice(value: $0.value, label: options.roleWord($0.value)) }), selection: $filters.role)
                    }
                    VStack(alignment: .leading, spacing: 12) {
                        SheetTitle(text: "Orden", hairline: true)
                        BrandSegments(
                            segments: [
                                BrandSegments<PeopleOrder>.Segment(value: .asc, label: "A→Z"),
                                BrandSegments<PeopleOrder>.Segment(value: .desc, label: "Z→A"),
                            ],
                            selection: $filters.sort
                        )
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 12)
                .padding(.bottom, 24)
            }
            .background(BS.base.ignoresSafeArea())
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack(spacing: 10) {
                    Button(shown == 1 ? "Ver 1 persona" : "Ver \(shown) personas") { dismiss() }
                        .buttonStyle(BrandButtonStyle())
                    if !filters.isEmpty {
                        Button("Limpiar filtros") { filters = PeopleFilters() }
                            .buttonStyle(WordButtonStyle())
                            .font(.bsBody(15, .semibold))
                            .foregroundStyle(BS.accent)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
                .background(.bar)
            }
            .navigationTitle("Filtros")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } }
            }
        }
        .presentationDetents([.medium, .large])
        .haptic(.pick, trigger: filters)
    }

    private func choices(_ list: [PeopleChoice]) -> [BrandSegments<String?>.Segment] {
        [BrandSegments<String?>.Segment(value: nil, label: "Todos")] + list.map { BrandSegments<String?>.Segment(value: $0.value, label: $0.label) }
    }
}

// MARK: The person

struct PersonSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let controller: PeopleController
    let token: String
    let options: PeopleOptions

    /// The person as the sheet was opened for, so the form keeps its own copy even if the list drops them.
    @State private var editing: TeamPerson?
    @State private var settingPassword: TeamPerson?
    @State private var choosingPhoto = false
    @State private var pickingLibrary = false
    @State private var pickingCamera = false
    @State private var picked: PhotosPickerItem?
    @State private var confirmDisable = false
    @State private var confirmDelete = false
    @State private var confirmRevoke = false
    /// The action on its way; every action waits for it.
    @State private var busy: String?
    @State private var needsReauth = false
    @State private var line: ProfileLineText?
    /// The delete's last refusal, for «Deshabilitar acceso» or «Reintentar» (D12).
    @State private var refusal: PeopleRefusal?

    private var person: TeamPerson? { controller.person(token) }

    var body: some View {
        let _ = Fluidez.hit("PersonSheet")
        NavigationStack {
            ScrollView {
                if let person {
                    content(person)
                        .padding(.horizontal, 16)
                        .padding(.bottom, 32)
                } else {
                    Text(PeopleCopy.gone)
                        .font(.bsBody(15))
                        .foregroundStyle(BS.inkMuted)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 40)
                }
            }
            .background(BS.base.ignoresSafeArea())
            .navigationTitle(person?.shownName ?? PeopleCopy.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } }
            }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .interactiveDismissDisabled(busy != nil)
        .sheet(item: $editing) { person in
            PersonFormSheet(original: person, options: options, controller: controller) { text in
                line = .init(text: text, good: true)
            }
        }
        .sheet(item: $settingPassword) { person in
            PersonPasswordSheet(person: person) { text in
                line = .init(text: text, good: true)
                Task { await controller.reload(model) }
            }
        }
        .onDisappear {
            // D12: a delete whose cleanup failed left the person deleted; the list follows.
            if refusal?.deleted == true { Task { await controller.reload(model) } }
        }
        .confirmationDialog("Cambiar foto", isPresented: $choosingPhoto, titleVisibility: .visible) {
            Button("Elegir de tus fotos") { pickingLibrary = true }
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button("Tomar foto") { pickingCamera = true }
            }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text("Se recorta cuadrada, como se ve en el equipo.")
        }
        .photosPicker(isPresented: $pickingLibrary, selection: $picked, matching: .images, preferredItemEncoding: .compatible)
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task {
                guard let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) else { return }
                await upload(image)
            }
        }
        .fullScreenCover(isPresented: $pickingCamera) {
            CameraPicker { image in
                pickingCamera = false
                if let image { Task { await upload(image) } }
            }
            .ignoresSafeArea()
        }
        .confirmationDialog(person.map { PeopleCopy.disableQuestion($0.shownName) } ?? "", isPresented: $confirmDisable, titleVisibility: .visible) {
            Button("Deshabilitar", role: .destructive) { Task { await setAccess(disabled: true) } }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text(PeopleCopy.disableDetail)
        }
        .confirmationDialog(person.map { PeopleCopy.deleteQuestion($0.name) } ?? "", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Eliminar", role: .destructive) { Task { await delete() } }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text(PeopleCopy.deleteDetail)
        }
        .confirmationDialog(person.map { PeopleCopy.revokeQuestion($0.shownName) } ?? "", isPresented: $confirmRevoke, titleVisibility: .visible) {
            Button("Cerrar sesiones") { Task { await revoke() } }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text(PeopleCopy.revokeDetail)
        }
    }

    @ViewBuilder
    private func content(_ person: TeamPerson) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            header(person)
            if needsReauth {
                ReauthCard(reason: PeopleCopy.reauth, renewed: { needsReauth = false }, line: $line)
            }
            if let line {
                ProfileLine(text: line.text, tone: line.good ? BS.positive : BS.warning)
            }
            if let refusal {
                refusalActions(refusal, person: person)
            }
            facts(person)
            actions(person)
            Text(PeopleCopy.impersonation)
                .font(.bsBody(13))
                .foregroundStyle(BS.inkDim)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.top, 8)
        .disabled(busy != nil)
    }

    private func header(_ person: TeamPerson) -> some View {
        HStack(spacing: 16) {
            Button { choosingPhoto = true } label: {
                ZStack(alignment: .bottomTrailing) {
                    FaceView(name: person.shownName, photo: person.photoUrl, size: 76)
                        .overlay {
                            if busy == "photo" {
                                Circle().fill(BS.base.opacity(0.55))
                                ProgressView().tint(BS.ink)
                            }
                        }
                    Image(systemName: "camera.fill")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(BS.onBrand)
                        .frame(width: 28, height: 28)
                        .background(Circle().fill(BS.brand))
                        .overlay(Circle().strokeBorder(BS.base, lineWidth: 2))
                        .offset(x: 2, y: 2)
                }
            }
            .buttonStyle(CardPressStyle())
            .staysBright(busy == "photo")
            .accessibilityLabel("Cambiar foto")
            VStack(alignment: .leading, spacing: 4) {
                Text(person.shownName)
                    .font(.bsDisplay(26))
                    .foregroundStyle(BS.ink)
                    .lineLimit(2)
                    .minimumScaleFactor(0.8)
                if person.alias != nil {
                    Text(person.name)
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkDim)
                }
                Text(person.disabled ? PeopleCopy.noAccess : options.roleWord(person.role))
                    .font(.bsBody(15, person.disabled ? .semibold : .regular))
                    .foregroundStyle(person.disabled ? BS.negative : BS.inkMuted)
            }
        }
    }

    private func facts(_ person: TeamPerson) -> some View {
        VStack(spacing: 0) {
            fact("Email", person.email.isEmpty ? "—" : person.email)
            divider
            fact("Tipo", PeopleList.facts(person, options: options).isEmpty ? "Sin Tipo" : PeopleList.facts(person, options: options))
            divider
            fact("Ministerios", ministriesLine(person))
            if !person.managesMinistries.isEmpty {
                divider
                fact("Administra", person.managesMinistries.map(options.ministryWord).joined(separator: " · "))
            }
            divider
            fact("Contraseña", person.hasPassword ? PeopleCopy.withPassword : PeopleCopy.ssoOnly)
        }
        .cardSurface()
    }

    /// «Alabanza · Jóvenes (Líder de Invencibles)».
    private func ministriesLine(_ person: TeamPerson) -> String {
        person.ministries.map { (id: String) -> String in
            let word = options.ministryWord(id)
            guard let level = person.ministryRoles.first(where: { $0.ministry == id }) else { return word }
            var detail = options.levelWord(level.level)
            let groups = level.level == "leader" ? level.leaderOf : level.groups
            if !groups.isEmpty {
                detail += (level.level == "leader" ? " de " : " · ") + groups.map { options.groupWord(id, $0) }.joined(separator: ", ")
            }
            return "\(word) (\(detail))"
        }
        .joined(separator: " · ")
    }

    private var divider: some View {
        Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1).padding(.leading, 14)
    }

    private func fact(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label.uppercased())
                .font(.bsLabel(11))
                .tracking(11 * 0.16)
                .foregroundStyle(BS.inkDim)
            Text(value)
                .font(.bsBody(16))
                .foregroundStyle(BS.ink)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .accessibilityElement(children: .combine)
    }

    private func actions(_ person: TeamPerson) -> some View {
        VStack(spacing: 0) {
            action("pencil", "Editar") { editing = person }
            divider
            action("key", "Contraseña") { settingPassword = person }
            divider
            action("camera", "Cambiar foto") { choosingPhoto = true }
            if !person.isSelf {
                divider
                action("iphone.slash", "Cerrar sesiones de la app", running: busy == "revoke") { confirmRevoke = true }
                divider
                if person.disabled {
                    action("checkmark.shield", "Habilitar acceso", running: busy == "access") { Task { await setAccess(disabled: false) } }
                } else {
                    action("nosign", "Deshabilitar acceso", tint: BS.negative, running: busy == "access") { confirmDisable = true }
                }
                divider
                action("trash", "Eliminar", tint: BS.negative, running: busy == "delete") { confirmDelete = true }
            }
        }
        .cardSurface()
    }

    private func action(_ icon: String, _ title: String, tint: Color = BS.ink, running: Bool = false, _ tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.system(size: 15))
                    .foregroundStyle(tint == BS.ink ? BS.accent : tint)
                    .frame(width: 24)
                Text(title)
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(tint)
                Spacer(minLength: 8)
                if running { ProgressView() }
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 50)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .staysBright(running)
    }

    @ViewBuilder
    private func refusalActions(_ refusal: PeopleRefusal, person: TeamPerson) -> some View {
        if refusal.deleted {
            Button("Reintentar") { Task { await delete() } }
                .buttonStyle(BrandButtonStyle())
        } else if refusal.offerRetire, !person.disabled {
            Button("Deshabilitar acceso") { confirmDisable = true }
                .buttonStyle(BrandButtonStyle())
        }
    }

    // MARK: The writes

    /// The shared reading of an outcome that is not a success. True when the person is gone.
    private func settle<Answer: Equatable & Sendable>(_ outcome: PeopleWrite<Answer>) async -> Bool {
        switch outcome {
        case .saved:
            return false
        case .reauthRequired:
            needsReauth = true
            line = .init(text: PeopleCopy.reauth, good: false)
        case .gone:
            model.toast = .bad(PeopleCopy.gone)
            await controller.reload(model)
            dismiss()
            return true
        case .refused(let r):
            line = .init(text: r.text, good: false)
            refusal = r
        case .unknown:
            line = .init(text: PeopleCopy.unknown, good: false)
            await controller.reload(model)
        case .failed:
            line = .init(text: PeopleCopy.notSaved, good: false)
        }
        return false
    }

    private func begin(_ name: String) -> Bool {
        guard busy == nil else { return false }
        busy = name
        line = nil
        refusal = nil
        return true
    }

    private func setAccess(disabled: Bool) async {
        guard begin("access") else { return }
        defer { busy = nil }
        let outcome = await model.setPersonAccess(token, disabled: disabled)
        if case .saved(let answer) = outcome {
            if let person = answer.person { controller.adopt(person) }
            line = .init(text: disabled ? PeopleCopy.accessOff : PeopleCopy.accessOn, good: true)
            await controller.reload(model)
            return
        }
        _ = await settle(outcome)
    }

    private func revoke() async {
        guard begin("revoke") else { return }
        defer { busy = nil }
        let outcome = await model.revokePersonSessions(token)
        if case .saved(let answer) = outcome {
            line = .init(text: PeopleCopy.revoked(answer.revoked), good: true)
            return
        }
        _ = await settle(outcome)
    }

    /// D12: a 404 after a delete is done (someone else may have deleted them); the list is read again.
    private func delete() async {
        guard begin("delete") else { return }
        defer { busy = nil }
        let outcome = await model.deletePerson(token)
        switch outcome {
        case .saved, .gone:
            model.toast = .good(PeopleCopy.deleted)
            controller.drop(token)
            await controller.reload(model)
            dismiss()
        default:
            _ = await settle(outcome)
        }
    }

    private func upload(_ image: UIImage) async {
        // HEIC never leaves the phone: a square JPEG ≤ 1024 px (N-PF1 D5).
        guard let jpeg = PhotoPrep.squareJPEG(image), begin("photo") else { return }
        defer { busy = nil }
        let outcome = await model.uploadPersonPhoto(token, jpeg: jpeg)
        if case .saved = outcome {
            line = .init(text: PeopleCopy.photoChanged, good: true)
            await controller.reload(model)
            return
        }
        _ = await settle(outcome)
    }
}

// MARK: «Agregar» / «Editar»

struct PersonFormSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// nil = «Agregar».
    let original: TeamPerson?
    let options: PeopleOptions
    let controller: PeopleController
    let done: (String) -> Void

    @State private var draft: PersonDraft
    @State private var saving = false
    @State private var needsReauth = false
    @State private var line: ProfileLineText?
    @State private var confirmLeave = false

    init(original: TeamPerson?, options: PeopleOptions, controller: PeopleController, done: @escaping (String) -> Void) {
        self.original = original
        self.options = options
        self.controller = controller
        self.done = done
        _draft = State(initialValue: original.map(PersonDraft.init(person:)) ?? PersonDraft())
    }

    private var leveledIds: [String] { options.leveled.map(\.value) }

    private var pendingBody: PeopleBody {
        if let original { return draft.editBody(from: original, leveled: leveledIds) }
        return draft.createBody(leveled: leveledIds)
    }

    /// Something typed or ticked that closing would lose.
    private var dirty: Bool { original == nil ? draft != PersonDraft() : !pendingBody.isEmpty }

    var body: some View {
        let _ = Fluidez.hit("PersonFormSheet")
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) { fields }
                    .padding(20)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(BS.base.ignoresSafeArea())
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if needsReauth || line != nil {
                    VStack(alignment: .leading, spacing: 10) {
                        if needsReauth {
                            ReauthCard(reason: PeopleCopy.reauth, renewed: { needsReauth = false }, line: $line)
                        }
                        if let line { ProfileLine(text: line.text, tone: line.good ? BS.positive : BS.warning) }
                    }
                    .padding(.horizontal, 20)
                    .padding(.vertical, 12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(.bar)
                }
            }
            .navigationTitle(original == nil ? "Agregar miembro" : "Editar miembro")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(BS.base, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar") { if dirty { confirmLeave = true } else { dismiss() } }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button("Guardar") { Task { await save() } }
                            .disabled(original != nil && pendingBody.isEmpty)
                    }
                }
            }
        }
        .interactiveDismissDisabled(saving || dirty)
        .discardDialog(isPresented: $confirmLeave) { dismiss() }
        .presentationDetents([.large])
    }

    @ViewBuilder
    private var fields: some View {
        ProfileField(label: "Nombre", hint: nil) {
            TextField("Nombre completo", text: $draft.name)
                .textContentType(.name)
        }
        ProfileField(label: "Alias", hint: nil) {
            TextField("Nombre corto o apodo (opcional)", text: $draft.alias)
                .textContentType(.nickname)
        }
        ProfileField(label: "Email", hint: nil) {
            TextField("correo@ejemplo.com", text: $draft.email)
                .textContentType(.emailAddress)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
        }
        roleField
        chips("Tipo", options.types, selected: draft.memberType) { draft.memberType = PersonDraft.toggled(draft.memberType, $0) }
        if draft.memberType.contains("instrumento") {
            VStack(alignment: .leading, spacing: 8) {
                chips("Instrumentos", options.instruments.map { PeopleChoice(value: $0, label: $0) }, selected: draft.instruments) {
                    draft.instruments = PersonDraft.toggled(draft.instruments, $0)
                }
                hint("Vacío = no se asigna en automático; el planner lo sigue listando como «sin declarar».")
            }
        }
        if draft.memberType.contains("voz"), draft.memberType.contains("instrumento") {
            VStack(alignment: .leading, spacing: 6) {
                Toggle(isOn: $draft.singsAndPlays) {
                    Text("Canta y toca a la vez")
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                }
                .toggleStyle(BrandToggleStyle())
                hint("Sin marcar, nunca tiene una voz y un instrumento en el mismo servicio.")
            }
        }
        chips("Ministerios", options.ministries, selected: draft.ministries) { draft.ministries = PersonDraft.toggled(draft.ministries, $0) }
        ForEach(options.leveled.filter { draft.ministries.contains($0.value) }, id: \.value) { leveled in
            levelBlock(leveled)
        }
        VStack(alignment: .leading, spacing: 8) {
            chips("Administra ministerios", options.manageable, selected: draft.managesMinistries) {
                draft.managesMinistries = PersonDraft.toggled(draft.managesMinistries, $0)
            }
            hint("Otorga administración del ministerio. No implica membresía.")
        }
        if original != nil {
            VStack(alignment: .leading, spacing: 12) {
                SheetTitle(text: "Correos", hairline: true)
                ForEach(options.prefRows(role: draft.role)) { row in
                    Toggle(isOn: Binding(
                        get: { draft.emailPrefs[row.field] ?? true },
                        set: { draft.emailPrefs[row.field] = $0 }
                    )) {
                        Text(row.label)
                            .font(.bsBody(16))
                            .foregroundStyle(BS.ink)
                    }
                    .toggleStyle(BrandToggleStyle())
                }
            }
        }
    }

    private var roleField: some View {
        VStack(alignment: .leading, spacing: 6) {
            label("Rol en Alabanza")
            Menu {
                Picker("Rol en Alabanza", selection: $draft.role) {
                    ForEach(options.roles, id: \.value) { Text($0.label).tag($0.value) }
                }
            } label: {
                HStack {
                    Text(options.roles.first { $0.value == draft.role }?.label ?? draft.role)
                        .font(.bsBody(17))
                        .foregroundStyle(BS.ink)
                    Spacer()
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(BS.inkDim)
                }
                .padding(12)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.12), lineWidth: 1))
            }
        }
    }

    private func levelBlock(_ leveled: PeopleLeveled) -> some View {
        let id = leveled.value
        let current = draft.level(id)
        let ledOptions = leveled.groups.filter { current.groups.contains($0.value) }
        return VStack(alignment: .leading, spacing: 10) {
            SheetTitle(text: leveled.label, hairline: true)
            BrandSegments(
                segments: options.levels.map { BrandSegments<String>.Segment(value: $0.value, label: $0.label) },
                selection: Binding(get: { draft.level(id).level }, set: { draft.setLevel(id, $0) })
            )
            chips("Grupos", leveled.groups, selected: current.groups) { draft.toggleGroup(id, $0) }
            if current.level == "leader" {
                if ledOptions.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        label("Lidera")
                        hint("Marca primero sus grupos.")
                    }
                } else {
                    chips("Lidera", ledOptions, selected: current.leaderOf) { draft.toggleLed(id, $0) }
                }
            }
            hint("Admin administra todo \(leveled.label). Un líder planea solo los grupos que lidera; en los demás es miembro. No da acceso a Alabanza.")
        }
    }

    private func chips(_ title: String, _ list: [PeopleChoice], selected: [String], toggle: @escaping (String) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            label(title)
            FlowLayout(lineSpacing: 8) {
                ForEach(list, id: \.value) { choice in
                    SongChip(text: choice.label, selected: selected.contains(choice.value)) { toggle(choice.value) }
                        .padding(.trailing, 6)
                }
            }
        }
    }

    private func label(_ text: String) -> some View {
        Text(text.uppercased())
            .font(.bsLabel(12))
            .tracking(12 * 0.22)
            .foregroundStyle(BS.sheetTitle)
    }

    private func hint(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(13))
            .foregroundStyle(BS.inkDim)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func save() async {
        guard !saving else { return }
        let body = pendingBody
        if original != nil, body.isEmpty { return }
        if let problem = draft.problem(body: body, leveled: leveledIds) {
            line = .init(text: problem, good: false)
            return
        }
        saving = true
        defer { saving = false }
        line = nil
        if let original {
            let outcome = await model.editPerson(original.token, body)
            if case .saved(let answer) = outcome {
                if let person = answer.person { controller.adopt(person) }
                done(PeopleCopy.updated(ruleLines: answer.ruleLines, notes: answer.ruleNotes))
                dismiss()
                await controller.reload(model)
                return
            }
            await settle(outcome)
        } else {
            let outcome = await model.createPerson(body)
            if case .saved(let answer) = outcome {
                if let person = answer.person { controller.adopt(person) }
                done(PeopleCopy.added)
                dismiss()
                await controller.reload(model)
                return
            }
            await settle(outcome)
        }
    }

    /// What typed stays in every case; an unknown outcome is never repeated (D4): the list is read again.
    private func settle<Answer: Equatable & Sendable>(_ outcome: PeopleWrite<Answer>) async {
        switch outcome {
        case .saved:
            break
        case .reauthRequired:
            needsReauth = true
            line = .init(text: PeopleCopy.reauth, good: false)
        case .gone:
            // The person no longer exists: nothing here can be saved. The sheet below says so.
            model.toast = .bad(PeopleCopy.gone)
            dismiss()
            await controller.reload(model)
        case .refused(let r):
            line = .init(text: r.text, good: false)
        case .unknown:
            line = .init(text: PeopleCopy.unknown, good: false)
            await controller.reload(model)
        case .failed:
            line = .init(text: PeopleCopy.notSaved, good: false)
        }
    }
}

// MARK: «Contraseña»

struct PersonPasswordSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let person: TeamPerson
    let done: (String) -> Void
    @State private var password = ""
    @State private var confirm = ""
    @State private var saving = false
    @State private var needsReauth = false
    @State private var line: ProfileLineText?

    var body: some View {
        let _ = Fluidez.hit("PersonPasswordSheet")
        ProfileEditScaffold(
            title: "Establecer contraseña",
            saving: saving,
            canSave: !saving && !password.isEmpty && !confirm.isEmpty,
            save: { Task { await save() } }
        ) {
            if needsReauth {
                ReauthCard(reason: PeopleCopy.reauth, renewed: renewed, line: $line)
            }
            Text("Para que \(person.shownName) entre con su correo además de Google. Sus sesiones abiertas no se cierran.")
                .font(.bsBody(14))
                .foregroundStyle(BS.inkMuted)
                .fixedSize(horizontal: false, vertical: true)
            FloatingField("Nueva contraseña", hint: "Mínimo 8 caracteres", text: password) { prompt in
                SecureField("Nueva contraseña", text: $password, prompt: prompt)
                    .textContentType(.newPassword)
            }
            FloatingField("Confirmar contraseña", text: confirm) { prompt in
                SecureField("Repetir contraseña", text: $confirm, prompt: prompt)
                    .textContentType(.newPassword)
            }
            if let line { ProfileLine(text: line.text, tone: line.good ? BS.positive : BS.warning) }
        }
    }

    /// As in Perfil: after a re-entry the passwords are typed again.
    private func renewed() {
        needsReauth = false
        password = ""
        confirm = ""
    }

    private func save() async {
        guard !saving else { return }
        guard password.count >= 8 else {
            line = .init(text: PeopleCopy.passwordShort, good: false)
            return
        }
        guard password == confirm else {
            line = .init(text: PeopleCopy.passwordMismatch, good: false)
            return
        }
        saving = true
        defer { saving = false }
        switch await model.setPersonPassword(person.token, password: password) {
        case .saved:
            done(PeopleCopy.passwordSet)
            dismiss()
        case .reauthRequired:
            needsReauth = true
            line = .init(text: PeopleCopy.reauth, good: false)
        case .gone:
            line = .init(text: PeopleCopy.gone, good: false)
        case .refused(let r):
            line = .init(text: r.text, good: false)
        case .unknown:
            line = .init(text: PeopleCopy.unknown, good: false)
        case .failed:
            line = .init(text: PeopleCopy.notSaved, good: false)
        }
    }
}
