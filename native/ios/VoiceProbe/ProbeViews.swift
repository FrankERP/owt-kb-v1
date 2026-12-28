import SwiftUI

// «Prueba de voces»: the hidden screen that measures, on a real phone, what the plan for recording voices only knew from
// a simulation (docs/VOICE_PROBE.md). For the super-admin, and only in a build made with probe.yml.

struct ProbeEntry: View {
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            AdminEntryRow(icon: "waveform", tint: BS.accent, title: ProbeCopy.entry, subtitle: ProbeCopy.entrySubtitle)
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .combine)
    }
}

struct ProbeScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @State private var probe = ProbeController()

    var body: some View {
        ScrollView {
            ProbeContent(probe: probe)
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
        }
        .background(BS.base.ignoresSafeArea())
        .navigationTitle(ProbeCopy.entry)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .onAppear {
            model.player.stop()
            Metronome.shared.stop()
            probe.look()
        }
        .onDisappear { probe.leave() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { probe.stop() }
            if phase == .active { probe.look() }
        }
        .task {
            // What is connected can change with the screen open.
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                probe.look()
            }
        }
    }
}

struct ProbeContent: View {
    let probe: ProbeController

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Mide tus audífonos y dos capas de voz. Lo que grabes no sale del teléfono y se borra al salir de esta pantalla.")
                .font(.bsBody(15))
                .foregroundStyle(BS.inkMuted)
                .padding(.top, 12)
            headphones
            if case .failed(let words) = probe.phase {
                Label(words, systemImage: "exclamationmark.triangle")
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.warning)
                    .fixedSize(horizontal: false, vertical: true)
            }
            beside
            worn
            sing
            ear
            results
        }
    }

    private var headphones: some View {
        HStack(spacing: 12) {
            Image(systemName: "headphones").font(.system(size: 20)).foregroundStyle(BS.accent)
            VStack(alignment: .leading, spacing: 2) {
                Text(probe.headphones?.worn == true ? probe.headphones?.name ?? "" : "Sin audífonos")
                    .font(.bsBody(17, .semibold)).foregroundStyle(BS.ink)
                Text(probe.headphones?.worn == true ? (probe.headphones?.bluetooth == true ? "Bluetooth" : "Cable") : "Conéctalos para empezar.")
                    .font(.bsBody(14)).foregroundStyle(BS.inkDim)
            }
        }
        .padding(16)
        .cardSurface()
    }

    private var beside: some View {
        ProbeCard(
            number: 1, title: "Pega el micrófono al audífono",
            words: "Con los audífonos puestos, pega la parte de abajo del teléfono a uno, como en una llamada. Si son de diadema, quítatelos y pon el teléfono en medio. No hables. Dura minuto y medio.",
            step: .beside, probe: probe, done: probe.run.first != nil
        ) {
            if let first = probe.run.first {
                ProbeLine("Retraso", ProbeCopy.lag(first.count))
                ProbeLine("Entre dos capas", ProbeCopy.ms(probe.run.between))
                ProbeLine("Se oyó durante la canción", "\(first.heard.count) de \(first.after.count)")
            }
        } start: { await probe.beside() }
    }

    private var worn: some View {
        ProbeCard(
            number: 2, title: "Solo el conteo",
            words: "Ponte bien los dos audífonos y sostén el teléfono enfrente, como para cantar. No hables. Son 7 segundos.",
            step: .worn, probe: probe, done: probe.run.worn != nil
        ) {
            if let worn = probe.run.worn {
                ProbeLine("El teléfono lo oyó", worn.heard ? "Sí, \(ProbeCopy.ms(worn.ms))" : "No")
            }
        } start: { await probe.worn() }
    }

    private var sing: some View {
        ProbeCard(
            number: 3, title: "Canta dos capas",
            words: probe.layerCount == 1
                ? "Ahora canta encima de la primera. Vas a oírla con la banda."
                : "Oyes 8 sonidos, luego 4 tiempos de banda, y entras tú. Canta o tararea lo que quieras.",
            step: .sing, probe: probe, done: probe.layerCount == 2,
            button: probe.layerCount == 0 ? "Grabar la primera" : probe.layerCount == 1 ? "Grabar encima" : "Grabarlas otra vez"
        ) {
            if probe.layerCount == 2 {
                Button(probe.listening ? "Parar" : "Escuchar las dos") { Task { await probe.listen() } }
                    .buttonStyle(ProbeQuietStyle())
                Text("¿Suenan a tiempo con la banda?").font(.bsBody(15, .semibold)).foregroundStyle(BS.ink)
                HStack(spacing: 10) {
                    choice("Sí", on: probe.run.inTime == true) { probe.say(inTime: true) }
                    choice("No, corridas", on: probe.run.inTime == false) { probe.say(inTime: false) }
                }
            }
        } start: { await probe.sing() }
    }

    private func choice(_ words: String, on: Bool, tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            Text(words).font(.bsBody(15, .semibold)).frame(maxWidth: .infinity, minHeight: 44).chosen(on, in: Capsule())
        }
        .buttonStyle(PressStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    @ViewBuilder
    private var ear: some View {
        ProbeCard(
            number: 4, title: "Elige de oído",
            words: probe.layerCount == 0 ? "Primero graba una capa en el paso 3." : "Son 5 preguntas. Oye la 1 y la 2, y di en cuál vas más a tiempo con la banda.",
            step: .ear, probe: probe, done: probe.run.ear != nil, blocked: probe.layerCount == 0, hidesStart: isAsking
        ) {
            if case .asking(let test) = probe.phase {
                Text("Pregunta \(test.asked + 1) de \(ProbeEarTest.questions)").font(.bsBody(15, .semibold)).foregroundStyle(BS.ink)
                HStack(spacing: 10) {
                    ForEach([1, 2], id: \.self) { which in
                        Button { probe.hear(which) } label: {
                            Label("\(which)", systemImage: probe.sounding == which ? "pause.fill" : "play.fill")
                                .font(.bsBody(20, .semibold))
                                .frame(maxWidth: .infinity, minHeight: 64)
                                .chosen(probe.sounding == which, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        }
                        .buttonStyle(PressStyle())
                        .accessibilityLabel(probe.sounding == which ? "Parar la \(which)" : "Oír la \(which)")
                    }
                }
                if probe.heardBoth {
                    Button("En la 1 voy más a tiempo") { probe.answer(.one) }.buttonStyle(ProbeQuietStyle())
                    Button("En la 2 voy más a tiempo") { probe.answer(.two) }.buttonStyle(ProbeQuietStyle())
                    Button("Las oigo igual") { probe.answer(.same) }.buttonStyle(ProbeQuietStyle())
                } else {
                    Text("Oye las dos para contestar.").font(.bsBody(14)).foregroundStyle(BS.inkDim)
                }
            } else if let ear = probe.run.ear {
                ProbeLine("Tu oído dijo", ProbeCopy.ms(ear))
            }
        } start: { await probe.startEar() }
    }

    private var isAsking: Bool {
        if case .asking = probe.phase { true } else { false }
    }

    @ViewBuilder
    private var results: some View {
        if probe.hasResults, !probe.busy {
            VStack(alignment: .leading, spacing: 12) {
                SheetTitle(text: "Resultados", hairline: true)
                Text(probe.report)
                    .font(.system(size: 13, design: .monospaced))
                    .foregroundStyle(BS.inkMuted)
                    .textSelection(.enabled)
                ShareLink(item: probe.report) { Text("Compartir resultados") }
                    .buttonStyle(BrandButtonStyle())
                Text("Para probar otros audífonos, conéctalos y empieza otra vez en el paso 1. Todo queda en la misma lista.")
                    .font(.bsBody(14)).foregroundStyle(BS.inkDim)
                Button("Borrar los resultados") { probe.clear() }
                    .buttonStyle(WordButtonStyle())
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.negative)
                    .frame(minHeight: 44)
            }
            .padding(.top, 8)
        }
    }
}

/// One step: what to do, its button, how it goes, and what it found.
private struct ProbeCard<Found: View>: View {
    let number: Int
    let title: String
    let words: String
    let step: ProbeController.Step
    let probe: ProbeController
    let done: Bool
    var button = "Empezar"
    var blocked = false
    var hidesStart = false
    @ViewBuilder let found: Found
    let start: () async -> Void

    private var live: ProbeController.Live? {
        if case .live(let live) = probe.phase, live.step == step { live } else { nil }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Text("\(number)").font(.bsDisplay(26)).foregroundStyle(BS.accent)
                Text(title).font(.bsBody(18, .semibold)).foregroundStyle(BS.ink)
                Spacer(minLength: 0)
                if done { Image(systemName: "checkmark").foregroundStyle(BS.positive).accessibilityLabel("Hecho") }
            }
            Text(words).font(.bsBody(15)).foregroundStyle(BS.inkMuted).fixedSize(horizontal: false, vertical: true)
            if let live {
                ProbeProgress(live: live)
                Button("Parar") { probe.stop() }.buttonStyle(ProbeQuietStyle())
            } else if probe.phase == .preparing(step) {
                ProgressView().frame(maxWidth: .infinity, minHeight: 50)
            } else {
                found
                if !hidesStart {
                    Button(done && button == "Empezar" ? "Repetir" : button) { Task { await start() } }
                        .buttonStyle(ProbeStartStyle(quiet: done))
                        .disabled(probe.busy || blocked)
                }
            }
        }
        .padding(16)
        .cardSurface()
    }
}

/// What to do this second, and how much is left.
private struct ProbeProgress: View {
    let live: ProbeController.Live

    var body: some View {
        TimelineView(.periodic(from: live.since, by: 0.1)) { context in
            let gone = min(live.seconds, max(0, context.date.timeIntervalSince(live.since)))
            VStack(alignment: .leading, spacing: 8) {
                Text(say(gone)).font(.bsDisplay(26)).foregroundStyle(BS.ink)
                ProgressView(value: gone, total: live.seconds).tint(BS.brand)
                Text("Faltan \(Int((live.seconds - gone).rounded(.up))) s").font(.bsBody(14)).monospacedDigit().foregroundStyle(BS.inkDim)
            }
        }
    }

    private func say(_ gone: Double) -> String {
        guard let entersAt = live.entersAt else { return "No lo muevas" }
        let left = entersAt - gone
        if left <= 0 { return "Canta" }
        return left < 3.5 ? "Entras en \(Int(left.rounded(.up)))" : "Todavía no cantes"
    }
}

private struct ProbeLine: View {
    let what: String
    let value: String

    init(_ what: String, _ value: String) {
        self.what = what
        self.value = value
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(what).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            Spacer(minLength: 8)
            Text(value).font(.bsBody(15, .semibold)).monospacedDigit().foregroundStyle(BS.ink)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct ProbeQuietStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.bsBody(16, .semibold))
            .foregroundStyle(BS.accent)
            .frame(maxWidth: .infinity, minHeight: 48)
            .overlay(Capsule().strokeBorder(BS.accent.opacity(0.5), lineWidth: 1))
            .contentShape(Capsule())
            .pressFeel(configuration.isPressed)
    }
}

/// The step's button: filled while it is still to do, an outline once it is only to repeat.
private struct ProbeStartStyle: ButtonStyle {
    let quiet: Bool

    func makeBody(configuration: Configuration) -> some View {
        if quiet {
            ProbeQuietStyle().makeBody(configuration: configuration)
        } else {
            BrandButtonStyle().makeBody(configuration: configuration)
        }
    }
}
