import SwiftUI

// «Generar mes» on the iPhone (ADR-0091 A-M1, spec `2026-12-04-native-generate-month-design.md` D8):
// the form (month, weekends, specials), the plan as service cards with faces, and the create as each
// service's status. The state lives in `AppModel.monthPlan` (D5); everything drawn here is
// presentational, so the snapshots draw it without a network.

// MARK: The entry

/// The Admin tab's «Generar mes» row, the first inside «Opciones de servicios».
struct GenerateMonthEntry: View {
    /// A create that is on its way or may continue: the row says so.
    let pending: Bool
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                Image(systemName: "calendar.badge.plus")
                    .font(.system(size: 15))
                    .foregroundStyle(BS.accent)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Generar mes")
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    Text(pending ? "Creación sin terminar · continuar" : "Planear con el solver y crear borradores")
                        .font(.bsBody(13))
                        .foregroundStyle(pending ? BS.warning : BS.inkDim)
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BS.inkDim)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.accent.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.accent.opacity(0.25), lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .combine)
    }
}

// MARK: The screen

struct GenerateMonthScreen: View {
    @Environment(AppModel.self) private var model
    /// Dates that already hold a service in the lists the app has (D5: information only).
    let storedDates: Set<String>
    /// Photos by unique name across the services the app holds.
    let photos: [String: String]
    let openDrafts: () -> Void
    @State private var confirming = false
    @State private var addingSpecial = false
    /// «Crear de todos modos» after the forced seats' names changed (A-M2 D5).
    @State private var confirmingWaivers = false
    /// The proposal's service being edited (A-M2), and its sheet's state: kept here so closing the
    /// sheet over an unsettled save hands its body to the plan.
    @State private var editing: ProposalEditOpen?
    @State private var editState = TeamEditState(target: .proposal(handle: "", service: ""))
    /// «Ver reglas» (A-M4 D6a): the rules Auto uses, one tap from the plan.
    @State private var showRules = false

    struct ProposalEditOpen: Identifiable, Equatable {
        let service: PlannedService
        let target: TeamEditTarget
        var id: String { "\(service.draftId ?? service.id)|\(target)" }
    }

    var body: some View {
        Group {
            if let state = model.monthPlan {
                GenerateMonthContent(
                    state: state,
                    storedDates: storedDates,
                    photos: photos,
                    act: act
                )
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(BS.base.ignoresSafeArea())
        .navigationTitle("Generar mes")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .onAppear { model.openMonthPlan() }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Ver reglas") { showRules = true }
                    .font(.bsBody(15, .semibold))
            }
        }
        .navigationDestination(isPresented: $showRules) {
            RulesScreenHost()
        }
        .alert("¿Crear los borradores?", isPresented: $confirming) {
            Button("Cancelar", role: .cancel) {}
            Button("Crear") { Task { await model.createMonthDrafts() } }
        } message: {
            Text(model.monthPlan?.createConfirmation ?? MonthPlanCopy.confirm(0))
        }
        .alert(ProposalEditCopy.waiversChangedTitle, isPresented: $confirmingWaivers) {
            Button("Cancelar", role: .cancel) {}
            Button(ProposalEditCopy.createAnyway) { Task { await model.acceptMonthWaivers() } }
        } message: {
            Text(waiversMessage)
        }
        .sheet(item: $editing, onDismiss: {
            // A save whose answer never came stays with the plan (A-M2 D6: «Confirmar cambio»).
            if let body = editState.pending, !editState.saving, case .proposal(let handle, let service) = editState.target {
                model.keepUnsettledProposalEdit(handle: handle, service: service, body: body)
            }
        }) { open in
            TeamEditSheet(state: $editState, context: TeamEditContext(planned: open.service, photos: photos), onSaved: {})
        }
        .sheet(isPresented: $addingSpecial) {
            if let form = model.monthPlan?.form {
                SpecialSheet(days: form.specialDays, current: form.current) { special in
                    model.monthPlan?.form.add(special)
                }
                .presentationDetents([.medium, .large])
            }
        }
        .sensoryFeedback(.success, trigger: model.monthPlan?.create?.end == .done)
    }

    private func act(_ action: GenerateMonthAction) {
        switch action {
        case .chooseMonth(let month): model.monthPlan?.form.choose(first: month)
        case .chooseLength(let length): model.monthPlan?.form.choose(length: length)
        case .toggle(let date): model.monthPlan?.form.toggle(date)
        case .addSpecial: addingSpecial = true
        case .removeSpecial(let id): model.monthPlan?.form.remove(id)
        case .generate: Task { await model.generateMonth() }
        case .backToForm: model.monthPlan?.backToForm()
        case .create: confirming = true
        case .continueCreate: Task { await model.continueMonthDrafts() }
        case .acceptWaivers: confirmingWaivers = true
        case .confirmEdit: Task { await model.confirmUnsettledProposalEdit() }
        case .edit(let service):
            guard let state = model.monthPlan, state.canEdit(service), let handle = state.currentHandle, let id = service.draftId else { return }
            let target = TeamEditTarget.proposal(handle: handle, service: id)
            editState = TeamEditState(target: target)
            editing = ProposalEditOpen(service: service, target: target)
        case .regenerate: Task { await model.regenerateMonth() }
        case .openDrafts:
            model.monthPlan?.finish()
            openDrafts()
        case .newMonth: model.monthPlan?.finish()
        }
    }

    private var waiversMessage: String {
        guard case .waiversChanged(let list) = model.monthPlan?.create?.end else { return "" }
        return ([ProposalEditCopy.waiversChanged] + list.map(\.line)).joined(separator: "\n")
    }
}

enum GenerateMonthAction {
    case chooseMonth(String), chooseLength(Int), toggle(String), addSpecial, removeSpecial(UUID)
    case generate, backToForm, create, continueCreate, regenerate, openDrafts, newMonth
    /// A-M2: «Editar» on a card, «Confirmar cambio», «Crear de todos modos».
    case edit(PlannedService), confirmEdit, acceptWaivers
}

/// Presentational: the whole screen for one state.
struct GenerateMonthContent: View {
    let state: MonthPlanState
    let storedDates: Set<String>
    let photos: [String: String]
    let act: (GenerateMonthAction) -> Void
    /// False for the snapshots, which cannot size a scroll view: the content, then the bar.
    var scrolls = true
    /// The solve was seen here, so its plan fills in; a plan found on coming back is simply there.
    @State private var watched = false

    var body: some View {
        if scrolls {
            ScrollView { content }
                .safeAreaInset(edge: .bottom, spacing: 0) { bar }
                .animation(.snappy(duration: 0.25), value: state)
                .onChange(of: state.solving, initial: true) { _, now in if now { watched = true } }
        } else {
            VStack(spacing: 0) {
                content
                bar
            }
        }
    }

    private var content: some View {
            VStack(alignment: .leading, spacing: 18) {
                header
                if state.solving {
                    SolvingView(dates: state.form.weekendDates.filter(state.form.isIncluded))
                } else if let plan = state.plan {
                    if let problem = state.problem { ProblemBox(problem: problem, retry: { act(.generate) }) }
                    PlanView(plan: plan, state: state, photos: photos, fills: watched, act: act)
                } else {
                    if let problem = state.problem { ProblemBox(problem: problem, retry: { act(.generate) }) }
                    MonthForm(form: state.form, storedDates: storedDates, act: act)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 32)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("ADMIN")
                .font(.bsLabel(11))
                .tracking(11 * 0.22)
                .foregroundStyle(BS.sheetTitle)
            Text("GENERAR MES")
                .font(.bsDisplay(28))
                .tracking(0.56)
                .foregroundStyle(BS.ink)
            Text(subtitle)
                .font(.bsBody(14))
                .foregroundStyle(BS.inkMuted)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.top, 8)
    }

    private var subtitle: String {
        if state.plan != nil {
            let months = state.form.horizon.map { MonthCalendar.label($0, current: state.form.current) }
            return "Propuesta del solver para \(joinNames(months)). Los servicios ya guardados se respetan tal cual."
        }
        return "El mismo solver que «Generar mes» en la web. Los servicios se crean como borradores: nadie recibe aviso hasta que los publiques."
    }

    @ViewBuilder
    private var bar: some View {
        if state.solving {
            BottomBar { solvingLine }
        } else if let plan = state.plan {
            planBar(plan)
        } else {
            BottomBar {
                Text(countLine)
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Spacer(minLength: 8)
                Button("Generar") { act(.generate) }
                    .buttonStyle(PillButtonStyle())
                    .disabled(state.form.serviceCount == 0)
                    .opacity(state.form.serviceCount == 0 ? 0.4 : 1)
            }
        }
    }

    private var countLine: String {
        let n = state.form.serviceCount
        return n == 1 ? "1 servicio por planear" : "\(n) servicios por planear"
    }

    @ViewBuilder
    private func planBar(_ plan: MonthPlanAnswer) -> some View {
        if let create = state.create {
            BottomBar {
                if create.inFlight {
                    waiting("Creando borradores…")
                    Spacer(minLength: 0)
                } else {
                    switch create.end {
                    case .done:
                        Text(MonthPlanCopy.done(create.createdCount))
                            .font(.bsBody(15, .semibold))
                            .foregroundStyle(BS.positive)
                            .lineLimit(2)
                        Spacer(minLength: 8)
                        Button("Ver borradores") { act(.openDrafts) }.buttonStyle(PillButtonStyle())
                    case .again(let line):
                        VStack(alignment: .leading, spacing: 8) {
                            Text(line).font(.bsBody(14)).foregroundStyle(BS.warning).fixedSize(horizontal: false, vertical: true)
                            HStack {
                                Button("Generar de nuevo") { act(.regenerate) }.buttonStyle(QuietButtonStyle())
                                Spacer(minLength: 8)
                                Button("Continuar") { act(.continueCreate) }.buttonStyle(PillButtonStyle())
                            }
                        }
                    case .regenerate(let line):
                        VStack(alignment: .leading, spacing: 8) {
                            Text(line).font(.bsBody(14)).foregroundStyle(BS.warning).fixedSize(horizontal: false, vertical: true)
                            HStack {
                                Button("Ver borradores") { act(.openDrafts) }.buttonStyle(QuietButtonStyle())
                                Spacer(minLength: 8)
                                Button("Generar de nuevo") { act(.regenerate) }.buttonStyle(PillButtonStyle())
                            }
                        }
                    case .waiversChanged:
                        VStack(alignment: .leading, spacing: 8) {
                            Text(ProposalEditCopy.waiversChanged).font(.bsBody(14)).foregroundStyle(BS.warning).fixedSize(horizontal: false, vertical: true)
                            HStack {
                                Button("Generar de nuevo") { act(.regenerate) }.buttonStyle(QuietButtonStyle())
                                Spacer(minLength: 8)
                                Button(ProposalEditCopy.createAnyway) { act(.acceptWaivers) }.buttonStyle(PillButtonStyle())
                            }
                        }
                    case nil:
                        EmptyView()
                    }
                }
            }
        } else {
            BottomBar {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(barLines(plan), id: \.self) { line in
                        Text(line).font(.bsBody(14)).foregroundStyle(BS.warning).fixedSize(horizontal: false, vertical: true)
                    }
                    HStack {
                        Button("Cambiar fechas") { act(.backToForm) }.buttonStyle(QuietButtonStyle())
                        Spacer(minLength: 8)
                        if state.ended != nil {
                            Button("Generar de nuevo") { act(.generate) }.buttonStyle(PillButtonStyle())
                        } else if state.confirmingEdit {
                            waiting("Confirmando…")
                        } else if state.unsettledEdit != nil {
                            // Never «Crear» over a save that may have landed (A-M2 D6).
                            Button(ProposalEditCopy.confirmUnsettled) { act(.confirmEdit) }.buttonStyle(PillButtonStyle())
                        } else if state.currentHandle != nil {
                            Button(createLabel(state.creatable.count)) { act(.create) }.buttonStyle(PillButtonStyle())
                        } else if plan.outcome == "store_failed" {
                            Button("Generar de nuevo") { act(.generate) }.buttonStyle(PillButtonStyle())
                        }
                    }
                }
            }
        }
    }

    /// The lines over «Crear»: the solve's outcome, then what the edits left to say (A-M2 D6).
    private func barLines(_ plan: MonthPlanAnswer) -> [String] {
        if let ended = state.ended { return [ended] }
        var lines: [String] = []
        if let line = outcomeLine(plan) { lines.append(line) }
        if state.unsettledEdit != nil { lines.append(ProposalEditCopy.unsettled) }
        if let line = state.editLine { lines.append(line) }
        if let edited = state.edited {
            if !edited.checked { lines.append(ProposalEditCopy.unchecked) }
            if let left = ProposalEditCopy.remaining(revision: edited.revision) { lines.append(left) }
        }
        return lines
    }

    private func outcomeLine(_ plan: MonthPlanAnswer) -> String? {
        switch plan.outcome {
        case "stored": plan.handle == nil ? MonthPlanCopy.nothingToCreate : nil
        case "nothing_to_create": MonthPlanCopy.nothingToCreate
        default: MonthPlanCopy.storeFailed
        }
    }

    private func createLabel(_ n: Int) -> String { n == 1 ? "Crear 1 borrador" : "Crear \(n) borradores" }

    /// The seconds so far, never a percentage: the solver does not say how far along it is. The clock is only looked
    /// at; VoiceOver hears one line and is not interrupted by it.
    private var solvingLine: some View {
        HStack(spacing: 10) {
            ProgressView().tint(BS.accent)
            TimelineView(.periodic(from: state.solveStarted ?? Date(), by: 1)) { context in
                let seconds = MonthPlanCopy.elapsed(since: state.solveStarted, now: context.date)
                VStack(alignment: .leading, spacing: 1) {
                    Text(MonthPlanCopy.solving(seconds))
                        .font(.bsBody(15, .semibold))
                        .monospacedDigit()
                        .foregroundStyle(BS.ink)
                    Text(MonthPlanCopy.solvingHint(seconds))
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkMuted)
                }
            }
            Spacer(minLength: 0)
        }
        .frame(minHeight: 50)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Generando el mes. Puede tardar hasta un minuto.")
    }

    private func waiting(_ text: String) -> some View {
        HStack(spacing: 10) {
            ProgressView().tint(BS.accent)
            Text(text).font(.bsBody(15)).foregroundStyle(BS.inkMuted).lineLimit(1).minimumScaleFactor(0.8)
        }
    }
}

// MARK: The form

private struct MonthForm: View {
    let form: MonthPlanForm
    let storedDates: Set<String>
    let act: (GenerateMonthAction) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 10) {
                SheetTitle(text: "Mes")
                BrandSegments(
                    segments: form.choices.map { BrandSegments<String>.Segment(value: $0, label: MonthCalendar.label($0, current: form.current)) },
                    selection: Binding(get: { form.first }, set: { act(.chooseMonth($0)) })
                )
                BrandSegments(
                    segments: [BrandSegments<Int>.Segment(value: 1, label: "1 mes"), BrandSegments<Int>.Segment(value: 2, label: "2 meses")],
                    selection: Binding(get: { form.length }, set: { act(.chooseLength($0)) })
                )
            }
            ForEach(form.horizon, id: \.self) { month in
                weekends(month)
            }
            specials
        }
    }

    private func weekends(_ month: String) -> some View {
        let dates = form.weekendDates.filter { $0.hasPrefix(month) }
        return VStack(alignment: .leading, spacing: 10) {
            SheetTitle(text: "Fines de semana · \(MonthCalendar.label(month, current: form.current))", hairline: true)
            Text("Toca una fecha para quitarla del plan.")
                .font(.bsBody(13))
                .foregroundStyle(BS.inkDim)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 72), spacing: 8)], spacing: 8) {
                ForEach(dates, id: \.self) { date in
                    WeekendChip(date: date, included: form.isIncluded(date), stored: storedDates.contains(date)) {
                        act(.toggle(date))
                    }
                }
            }
        }
    }

    private var specials: some View {
        VStack(alignment: .leading, spacing: 10) {
            SheetTitle(text: "Especiales", hairline: true, count: form.specials.isEmpty ? nil : form.specials.count)
            ForEach(form.specials) { special in
                HStack(spacing: 12) {
                    DateLeaf(date: special.date, tone: .special)
                        .scaleEffect(0.8)
                        .frame(width: 48, height: 64)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(special.name).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                        Text(special.countsForFairness ? "Cuenta para equidad" : "No cuenta para equidad")
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkDim)
                    }
                    Spacer(minLength: 4)
                    Button { act(.removeSpecial(special.id)) } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(BS.inkMuted)
                            .frame(width: 36, height: 36)
                            .background(Circle().fill(BS.raised))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Quitar \(special.name)")
                }
                .padding(10)
                .cardSurface(tone: .special)
            }
            if form.canAddSpecial {
                Button { act(.addSpecial) } label: {
                    Label("Agregar especial", systemImage: "plus")
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.accent)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BS.accent.opacity(0.35), style: StrokeStyle(lineWidth: 1, dash: [5, 4])))
                }
                .buttonStyle(.plain)
            }
        }
    }
}

/// One weekend date: in the plan (the day's colour) or out (dim, struck).
private struct WeekendChip: View {
    let date: String
    let included: Bool
    let stored: Bool
    let toggle: () -> Void

    var body: some View {
        let leaf = ServiceDay.leaf(date)
        let tone: ServiceTone = MonthCalendar.weekday(date) == 0 ? .sunday : .saturday
        Button(action: toggle) {
            VStack(spacing: 2) {
                Text(leaf.weekday.uppercased())
                    .font(.bsLabel(10))
                    .tracking(10 * 0.16)
                    .foregroundStyle(included ? tone.color : BS.inkDim)
                Text(leaf.day)
                    .font(.bsDisplay(22))
                    .monospacedDigit()
                    .foregroundStyle(included ? BS.ink : BS.inkDim)
                    .strikethrough(!included, color: BS.inkDim)
                Text(stored ? "Guardado" : included ? "En el plan" : "Fuera")
                    .font(.bsBody(10))
                    .foregroundStyle(stored ? BS.positive : BS.inkDim)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity, minHeight: 72)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(included ? tone.wash : BS.raised.opacity(0.5)))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(included ? tone.color.opacity(0.35) : BS.ink.opacity(0.08), lineWidth: 1))
        }
        .buttonStyle(CardPressStyle())
        .sensoryFeedback(.selection, trigger: included)
        .accessibilityLabel("\(ServiceDay.longLabel(date)), \(included ? "en el plan" : "fuera del plan")\(stored ? ", ya guardado" : "")")
    }
}

/// «Agregar especial»: a date of the horizon, a name, and «Cuenta para equidad».
struct SpecialSheet: View {
    @Environment(\.dismiss) private var dismiss
    let days: [String]
    let current: String
    let add: (MonthPlanSpecial) -> Void
    @State private var date = ""
    @State private var name = ""
    @State private var counts = false

    var body: some View {
        NavigationStack {
            Form {
                Picker("Fecha", selection: $date) {
                    ForEach(days, id: \.self) { day in
                        Text(ServiceDay.longLabel(day).capitalizedFirst).tag(day)
                    }
                }
                TextField("Nombre (p. ej. Bautizos)", text: $name)
                    .font(.bsBody(16))
                    .onChange(of: name) { _, value in
                        if value.count > MonthPlanForm.maxNameLength { name = String(value.prefix(MonthPlanForm.maxNameLength)) }
                    }
                Toggle("Cuenta para equidad", isOn: $counts)
                    .tint(BS.accent)
            }
            .navigationTitle("Especial")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Agregar") {
                        add(MonthPlanSpecial(date: date, name: name, countsForFairness: counts))
                        dismiss()
                    }
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || !days.contains(date))
                }
            }
            .onAppear { if date.isEmpty { date = days.first ?? "" } }
        }
    }
}

// MARK: The plan

private struct ProblemBox: View {
    let problem: MonthPlanState.SolveProblem
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(problem.line, systemImage: "exclamationmark.triangle")
                .font(.bsBody(15, .semibold))
                .foregroundStyle(BS.warning)
            ForEach(Array(problem.reasons.enumerated()), id: \.offset) { _, reason in
                Text(reason).font(.bsBody(14)).foregroundStyle(BS.inkMuted).fixedSize(horizontal: false, vertical: true)
            }
            if problem.retry {
                Button("Intentar de nuevo", action: retry).buttonStyle(QuietButtonStyle())
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.warning.opacity(0.08)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.warning.opacity(0.3), lineWidth: 1))
    }
}

private struct SolvingView: View {
    let dates: [String]

    var body: some View {
        VStack(spacing: 12) {
            ForEach(dates.prefix(6), id: \.self) { date in
                HStack(alignment: .top, spacing: 14) {
                    DateLeaf(date: date, tone: MonthCalendar.weekday(date) == 0 ? .sunday : .saturday)
                    VStack(alignment: .leading, spacing: 10) {
                        SkeletonBlock(width: 140, height: 16)
                        HStack(spacing: -8) {
                            ForEach(0..<5, id: \.self) { _ in SkeletonBlock(width: 30, height: 30, radius: 15) }
                        }
                        SkeletonBlock(width: 200, height: 12)
                    }
                    Spacer(minLength: 0)
                }
                .padding(14)
                .cardSurface()
            }
        }
        .accessibilityLabel("Generando el mes")
    }
}

private struct PlanView: View {
    let plan: MonthPlanAnswer
    let state: MonthPlanState
    let photos: [String: String]
    var fills = false
    let act: (GenerateMonthAction) -> Void
    @State private var showFairness = false
    @State private var showDetails = false

    private var create: MonthPlanState.Create? { state.create }
    private var fohLabels: Set<String> { Set(state.services.flatMap { $0.foh.map(\.seat) }) }
    /// The solve's panels after an edit: what the solver saw, said so (A-M2 D6).
    private var before: String? { state.edited == nil ? nil : ProposalEditCopy.beforeEdits }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            ForEach(groups, id: \.month) { group in
                SheetTitle(text: ServiceDay.monthHeader(group.month + "-01"), hairline: true, count: group.services.count)
                ForEach(group.services) { service in
                    PlannedCard(
                        service: service,
                        unfilled: state.unfilled(in: service),
                        photos: photos,
                        row: create?.rows.first(where: { $0.date == service.date && $0.service == service.service }),
                        creating: create?.inFlight == true && service.planned,
                        fohLabels: fohLabels,
                        edit: state.canEdit(service) ? { act(.edit(service)) } : nil,
                        fills: fills
                    )
                }
            }
            if !plan.leftOut.isEmpty || !plan.refusedSpecials.isEmpty {
                notes("No se planearon", plan.leftOut.map { "\($0.service): \($0.reasons.joined(separator: " "))" }
                    + plan.refusedSpecials.map { "\($0.name) (\(ServiceDay.longLabel($0.date))): \($0.reason)" })
            }
            if !plan.unavailability.isEmpty {
                notes("No disponibles", subtitle: before, plan.unavailability.map { "\($0.name) · \($0.service) \(ServiceDay.leaf($0.date).day) \(ServiceDay.leaf($0.date).month)" })
            }
            if !plan.fairness.isEmpty {
                fold("Equidad", subtitle: before, open: $showFairness) {
                    ForEach(plan.fairness, id: \.self) { person in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(person.name).font(.bsBody(15, .semibold)).foregroundStyle(BS.ink)
                            Text(person.tabs.map { "\($0.tab) \($0.enEstePlan) en este plan · queda \($0.queda)" }.joined(separator: "\n"))
                                .font(.bsBody(13))
                                .foregroundStyle(BS.inkMuted)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            }
            let details = ([plan.runLine] + plan.stages + plan.notices).filter { !$0.isEmpty }
            if !details.isEmpty {
                fold("Detalles del solver", subtitle: before, open: $showDetails) {
                    ForEach(Array(details.enumerated()), id: \.offset) { _, line in
                        Text(line).font(.bsBody(13)).foregroundStyle(BS.inkMuted).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
    }

    private var groups: [(month: String, services: [PlannedService])] {
        let sorted = state.services.sorted { $0.date == $1.date ? $0.service < $1.service : $0.date < $1.date }
        var out: [(month: String, services: [PlannedService])] = []
        for service in sorted {
            let month = String(service.date.prefix(7))
            if out.last?.month == month { out[out.count - 1].services.append(service) } else { out.append((month, [service])) }
        }
        return out
    }

    private func notes(_ title: String, subtitle: String? = nil, _ lines: [String]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            SheetTitle(text: title, hairline: true, count: lines.count)
            if let subtitle { Text(subtitle).font(.bsBody(13)).foregroundStyle(BS.inkDim) }
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                Text(line).font(.bsBody(14)).foregroundStyle(BS.inkMuted).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func fold<Content: View>(_ title: String, subtitle: String? = nil, open: Binding<Bool>, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Button { open.wrappedValue.toggle() } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        SheetTitle(text: title)
                        if let subtitle { Text(subtitle).font(.bsBody(13)).foregroundStyle(BS.inkDim) }
                    }
                    Spacer()
                    Image(systemName: "chevron.down")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(BS.inkDim)
                        .rotationEffect(.degrees(open.wrappedValue ? 180 : 0))
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if open.wrappedValue { content() }
        }
        .padding(14)
        .cardSurface()
    }
}

/// One planned service: the date leaf, the label, the team by section with faces, the empty seats,
/// and, once a create answered, its status.
struct PlannedCard: View {
    let service: PlannedService
    let unfilled: [String]
    let photos: [String: String]
    let row: AppliedService?
    var creating = false
    /// The booth's seats across the plan, so an empty one is shown under Cabina.
    var fohLabels: Set<String> = []
    /// «Editar» (A-M2): offered only while the proposal can still change.
    var edit: (() -> Void)? = nil
    /// The solve just landed: the people come in seat by seat over the names of the seats (`SeatFill`).
    var fills = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var filled = false

    var body: some View {
        let sections = sections
        let rows = sections.reduce(0) { $0 + $1.rows.count }
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center, spacing: 12) {
                DateLeaf(date: service.date, tone: service.tone)
                VStack(alignment: .leading, spacing: 3) {
                    Text(service.service.uppercased())
                        .font(.bsDisplay(17))
                        .tracking(0.34)
                        .foregroundStyle(BS.ink)
                        .lineLimit(2)
                    if !sections.isEmpty {
                        Text(countLine)
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkDim)
                    }
                }
                Spacer(minLength: 4)
                status
            }
            // A service that will not be created still shows the team the solver gave it, dimmed.
            VStack(alignment: .leading, spacing: 12) {
                ForEach(Array(sections.enumerated()), id: \.element.id) { index, section in
                    RoleSectionView(
                        section: section, photos: photos,
                        first: sections.prefix(index).reduce(0) { $0 + $1.rows.count }, rows: rows,
                        shown: !fills || filled || reduceMotion
                    )
                }
            }
            if let clash = row?.clash {
                Text(clash).font(.bsBody(13)).foregroundStyle(BS.negative).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 14)
        .padding(.leading, 16)
        .padding(.trailing, 14)
        .cardSurface(tone: service.tone)
        .opacity(service.planned ? 1 : 0.55)
        .onAppear { filled = true }
        // With «Editar» the card keeps its button reachable on its own.
        .accessibilityElement(children: edit == nil ? .combine : .contain)
    }

    private var sections: [PlannedRoles.Section] {
        PlannedRoles.sections(service, unfilled: unfilled, fohLabels: fohLabels)
    }

    private var countLine: String {
        let n = Set(service.people).count
        let people = n == 1 ? "1 persona" : "\(n) personas"
        let empty = unfilled.count
        guard empty > 0 else { return people }
        return people + (empty == 1 ? " · 1 lugar sin cubrir" : " · \(empty) lugares sin cubrir")
    }

    @ViewBuilder
    private var status: some View {
        if let edit, service.planned {
            Button(action: edit) {
                HStack(spacing: 4) {
                    Image(systemName: "pencil").font(.system(size: 11, weight: .semibold))
                    Text(ProposalEditCopy.edit).font(.bsBody(13, .semibold))
                }
                .foregroundStyle(BS.accent)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(Capsule().fill(BS.accent.opacity(0.12)))
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Editar \(service.service)")
        } else if !service.planned {
            pill("No se creará", BS.inkDim)
        } else if let row {
            pill(MonthPlanCopy.status(row.status), color(row.status))
        } else if creating {
            ProgressView().controlSize(.small).tint(BS.accent)
        }
    }

    private func color(_ status: String) -> Color {
        switch status {
        case "created", "already": BS.positive
        case "refused", "blocked", "deleted": BS.negative
        default: BS.warning
        }
    }

    private func pill(_ text: String, _ color: Color) -> some View {
        Text(text)
            .font(.bsLabel(11))
            .foregroundStyle(color)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(Capsule().fill(color.opacity(0.12)))
            .lineLimit(1)
            .fixedSize()
    }
}

/// One section of a planned team: its name over a hairline, then one row per seat with the seat
/// first («LEAD», «BGV», «KEYS») and its people beside it.
private struct RoleSectionView: View {
    let section: PlannedRoles.Section
    let photos: [String: String]
    /// Its first row's place among the card's `rows`.
    let first: Int
    let rows: Int
    let shown: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                LineIcon(name: SeatGlyph.section(section.id), size: 12)
                    .foregroundStyle(BS.inkDim)
                Text(section.title.uppercased())
                    .font(.bsLabel(10))
                    .tracking(10 * 0.18)
                    .foregroundStyle(BS.inkDim)
                Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1)
            }
            ForEach(Array(section.rows.enumerated()), id: \.offset) { index, row in
                RoleLine(row: row, section: section.id, photos: photos, shown: shown, delay: SeatFill.delay(row: first + index, of: rows))
            }
        }
    }
}

private struct RoleLine: View {
    let row: PlannedRoles.Row
    let section: String
    let photos: [String: String]
    let shown: Bool
    let delay: Double
    /// The seat column grows with Dynamic Type; a longer name truncates instead of covering a face.
    @ScaledMetric(relativeTo: .body) private var labelWidth: CGFloat = 62

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Text(row.label)
                .font(.bsBody(13, .semibold))
                .foregroundStyle(BS.inkMuted)
                .lineLimit(1)
                .truncationMode(.tail)
                // A fixed column, never a scale factor: with one the flow beside it took the width
                // first and «Keys», «Coro» drew smaller than «Lead» (snapshots 2026-12-05).
                .frame(width: labelWidth, alignment: .leading)
                .padding(.top, 6)
            FlowLayout(lineSpacing: 6) {
                ForEach(Array(row.people.enumerated()), id: \.offset) { _, name in
                    HStack(spacing: 6) {
                        FaceView(name: name, photo: photos[name], size: 28, badge: section == "voces" ? nil : SeatGlyph.asset(for: row.label, section: section))
                        Text(name)
                            .font(.bsBody(14, .semibold))
                            .foregroundStyle(BS.ink)
                            .lineLimit(1)
                    }
                    .padding(.trailing, 12)
                }
                ForEach(0..<row.open, id: \.self) { _ in
                    HStack(spacing: 6) {
                        Circle()
                            .strokeBorder(BS.warning, style: StrokeStyle(lineWidth: 1.2, dash: [3, 3]))
                            .frame(width: 28, height: 28)
                        Text("Sin cubrir")
                            .font(.bsBody(14))
                            .foregroundStyle(BS.warning)
                            .lineLimit(1)
                    }
                    .padding(.trailing, 12)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            // Only the opacity: the row already has its size, so nothing moves as it fills.
            .opacity(shown ? 1 : 0)
            .animation(.easeOut(duration: SeatFill.fade).delay(delay), value: shown)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibility)
    }

    private var accessibility: String {
        var parts = row.people
        if row.open > 0 { parts.append(row.open == 1 ? "un lugar sin cubrir" : "\(row.open) lugares sin cubrir") }
        return "\(row.label): " + parts.joined(separator: ", ")
    }
}

// MARK: Pieces

private struct BottomBar<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        HStack(alignment: .center, spacing: 12) { content() }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(BS.card.ignoresSafeArea(edges: .bottom))
            .overlay(alignment: .top) { Rectangle().fill(BS.ink.opacity(0.10)).frame(height: 1) }
    }
}

private struct PillButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.bsBody(17, .semibold))
            .foregroundStyle(BS.base)
            .lineLimit(1)
            .padding(.horizontal, 24)
            .frame(minHeight: 50)
            .background(Capsule().fill(BS.accent))
            .opacity(configuration.isPressed ? 0.85 : 1)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.15), value: configuration.isPressed)
    }
}

private struct QuietButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.bsBody(15, .semibold))
            .foregroundStyle(BS.accent)
            .lineLimit(1)
            .padding(.horizontal, 14)
            .frame(minHeight: 44)
            .background(Capsule().strokeBorder(BS.accent.opacity(0.35), lineWidth: 1))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

/// Photos by name across the services the app holds, only where a name has exactly one photo
/// (`TeamEditContext`'s rule): never a wrong face.
enum MonthPlanPhotos {
    static func from(_ services: [AppService]) -> [String: String] {
        var seen: [String: Set<String>] = [:]
        for person in services.flatMap(\.people) {
            seen[person.name, default: []].insert(person.photo ?? "")
        }
        return seen.compactMapValues { photos in
            guard photos.count == 1, let only = photos.first, !only.isEmpty else { return nil }
            return only
        }
    }
}
