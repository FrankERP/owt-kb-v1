import AuthenticationServices
import PhotosUI
import SwiftUI
import UIKit

// «Tu perfil» (N-PF1 D9): the sheet from the avatar, now everything the web's /me and /me/ajustes hold —
// header (face with «Cambiar foto», name, role) · Perfil · Mi disponibilidad · Notificaciones · Calendario ·
// Apariencia · Seguridad · Privacidad y ayuda · Cerrar sesión. The server judges every write; the sheet only shows.

struct ProfileSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let me: Me
    @State private var editing: ProfileEdit?
    @State private var notice: String?

    private var profile: ProfileStore { model.profile }

    var body: some View {
        let _ = Fluidez.hit("ProfileSheet")
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 30) {
                    ProfileHeader(me: me)
                    ProfileSection(title: "Perfil") {
                        perfil
                        // MA1 D8: worship members only.
                        ActivityProfileFooter(me: me)
                    }
                    // The profile's way to the person's own days: the sheet closes, its tab (the Calendario, else Inicio) pushes the screen.
                    MyAvailabilityEntry {
                        dismiss()
                        model.openMyAvailability()
                    }
                    ProfileSection(title: "Notificaciones") {
                        if me.asksForNotifications {
                            PushProfileRows()
                            PushPrefsBlock(me: me)
                        }
                        EmailPrefsBlock(me: me)
                    }
                    if showsCalendar {
                        ProfileSection(title: "Calendario") { CalendarBlock() }
                    }
                    ProfileSection(title: "Apariencia") { AppearanceBlock() }
                    ProfileSection(title: "Seguridad") { security }
                    ProfileSection(title: LegalCopy.section) { LegalBlock() }
                    signOutButton
                }
                .padding(20)
                .padding(.bottom, 12)
            }
            .refreshable { await profile.load() }
            .background(BS.base.ignoresSafeArea())
            .navigationTitle(ProfileCopy.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(BS.base, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo") { dismiss() }
                }
            }
            .overlay(alignment: .bottom) {
                ToastSlot(toast: notice.map { .good($0) }).allowsHitTesting(false)
            }
            .task(id: notice) {
                guard let notice else { return }
                AccessibilityNotification.Announcement(notice).post()
                try? await Task.sleep(for: .seconds(AppToast.seconds))
                if !Task.isCancelled { self.notice = nil }
            }
        }
        // Every opening reads again: the devices, the calendar, whether the last sign-in is recent.
        .task { await profile.load() }
        .sheet(item: $editing) { edit in
            switch edit {
            case .alias: AliasSheet { notice = $0 }
            case .email: EmailSheet { notice = $0 }
            case .password: PasswordSheet { notice = $0 }
            case .deleteAccount: DeleteAccountSheet()
            }
        }
    }

    private var showsCalendar: Bool {
        switch profile.settings?.calendar {
        // Every ministry has a calendar, so «no disponible» is news to anyone.
        case .ready?, .unavailable?: true
        case nil: false
        }
    }

    // MARK: Perfil

    @ViewBuilder private var perfil: some View {
        switch profile.phase {
        case .idle, .loading where profile.settings == nil:
            ProfileSkeletonRows(count: 2)
        case .failed(let line) where profile.settings == nil:
            ProfileLoadFailed(line: line) { Task { await profile.load() } }
        default:
            let settings = profile.settings
            VStack(spacing: 0) {
                ProfileRow(title: "Alias", value: settings?.alias.flatMap { $0.isEmpty ? nil : $0 } ?? "Sin alias") {
                    editing = .alias
                }
                ProfileDivider()
                ProfileRow(title: "Correo", value: settings?.email ?? "Sin correo") {
                    editing = .email
                }
                if !me.ministryLabels.isEmpty {
                    ProfileDivider()
                    ProfileRow(title: "Ministerios", value: me.ministryLabels.joined(separator: " · "), action: nil)
                }
            }
            .profileCard()
        }
    }

    // MARK: Seguridad

    @ViewBuilder private var security: some View {
        if let settings = profile.settings {
            VStack(spacing: 0) {
                ProfileRow(
                    title: "Contraseña",
                    value: settings.hasPassword ? "Cambiar contraseña" : "Establecer contraseña",
                    detail: settings.hasPassword ? nil : "Para entrar con tu correo además de Google."
                ) {
                    editing = .password
                }
                // AD1 D5: what it deletes is on the next screen; nothing is sent from here.
                ProfileDivider()
                ProfileDestructiveRow(title: AccountDeletionCopy.row) {
                    editing = .deleteAccount
                }
            }
            .profileCard()
            DevicesBlock { notice = $0 }
        } else if case .failed = profile.phase {
            EmptyView()
        } else {
            ProfileSkeletonRows(count: 2)
        }
    }

    private var signOutButton: some View {
        Button(role: .destructive) {
            dismiss()
            Task { await model.signOut() }
        } label: {
            Text("Cerrar sesión")
                .font(.bsBody(17, .semibold))
                .foregroundStyle(BS.warning)
                .frame(maxWidth: .infinity, minHeight: 50)
                .overlay(Capsule().strokeBorder(BS.warning.opacity(0.4), lineWidth: 1))
        }
        .buttonStyle(PressStyle())
    }
}

// MARK: Privacidad y ayuda (App Store, Guideline 5.1.1(i))

enum LegalCopy {
    static let section = "Privacidad y ayuda"
    static let privacy = "Aviso de privacidad"
    static let privacyDetail = "Qué datos guardamos, quién los ve y cómo borrarlos."
    static let support = "Ayuda y soporte"
    static let supportDetail = "Preguntas frecuentes y cómo escribirnos."
}

/// Two rows that open the public pages in the browser. Not signed in, nothing sent: the pages are fixed
/// text, the same ones App Store Connect lists. The browser (not an in-app web view) because it is how the
/// app already opens every outside address, and the pages need nothing from the session.
private struct LegalBlock: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL

    var body: some View {
        let _ = Fluidez.hit("LegalBlock")
        VStack(spacing: 0) {
            ProfileRow(title: LegalCopy.privacy, value: LegalCopy.privacyDetail, icon: "hand.raised") {
                openURL(model.config.privacyURL)
            }
            ProfileDivider()
            ProfileRow(title: LegalCopy.support, value: LegalCopy.supportDetail, icon: "questionmark.circle") {
                openURL(model.config.supportURL)
            }
        }
        .profileCard()
    }
}

enum ProfileEdit: String, Identifiable {
    case alias, email, password, deleteAccount
    var id: String { rawValue }
}

// MARK: Header and photo (D5)

private struct ProfileHeader: View {
    @Environment(AppModel.self) private var model
    let me: Me
    @State private var choosing = false
    @State private var pickingLibrary = false
    @State private var pickingCamera = false
    @State private var picked: PhotosPickerItem?

    private var profile: ProfileStore { model.profile }

    var body: some View {
        let _ = Fluidez.hit("ProfileHeader")
        HStack(spacing: 16) {
            Button {
                choosing = true
            } label: {
                ZStack(alignment: .bottomTrailing) {
                    FaceView(name: me.displayName, photo: me.photoUrl, size: 76)
                        .overlay {
                            if profile.photoBusy {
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
            .disabled(profile.photoBusy)
            .staysBright(profile.photoBusy)
            .accessibilityLabel("Cambiar foto")
            VStack(alignment: .leading, spacing: 4) {
                Text(me.displayName)
                    .font(.bsDisplay(30))
                    .foregroundStyle(BS.ink)
                    .lineLimit(2)
                    .minimumScaleFactor(0.8)
                Text(me.roleLabel)
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                if let line = profile.photoLine {
                    Text(line)
                        .font(.bsBody(13))
                        .foregroundStyle(BS.warning)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .confirmationDialog("Cambiar foto", isPresented: $choosing, titleVisibility: .visible) {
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
                guard let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) else {
                    return
                }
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
    }

    private func upload(_ image: UIImage) async {
        // HEIC never leaves the phone: a square JPEG ≤ 1024 px, always under the server's 5 MB.
        guard let jpeg = PhotoPrep.squareJPEG(image) else { return }
        await profile.uploadPhoto(jpeg: jpeg)
    }
}

/// D5: square (as the web shows faces), ≤ 1024 px, JPEG q 0.85.
enum PhotoPrep {
    static let maxSide: CGFloat = 1024
    static let quality: CGFloat = 0.85

    static func squareJPEG(_ image: UIImage) -> Data? {
        let width = image.size.width * image.scale
        let height = image.size.height * image.scale
        let edge = min(width, height)
        guard edge > 0 else { return nil }
        let side = min(edge, maxSide).rounded(.down)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format)
        let squared = renderer.image { _ in
            let ratio = side / edge
            let drawWidth = width * ratio
            let drawHeight = height * ratio
            // `draw(in:)` honours the photo's orientation; the centre stays, the long side is cropped.
            image.draw(in: CGRect(x: (side - drawWidth) / 2, y: (side - drawHeight) / 2, width: drawWidth, height: drawHeight))
        }
        return squared.jpegData(compressionQuality: quality)
    }
}

/// «Tomar foto»: the system camera, front-facing first (a face).
struct CameraPicker: UIViewControllerRepresentable {
    let done: (UIImage?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        if UIImagePickerController.isCameraDeviceAvailable(.front) { picker.cameraDevice = .front }
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(done: done) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let done: (UIImage?) -> Void
        init(done: @escaping (UIImage?) -> Void) { self.done = done }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            done(info[.originalImage] as? UIImage)
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { done(nil) }
    }
}

// MARK: Push (N-N1 D9)

/// One switch per Alabanza push category, for the people asked for push. They show whatever iOS allows: they are the
/// server's choice of what buzzes, and the aviso stays in «Avisos» either way (D2).
private struct PushPrefsBlock: View {
    @Environment(AppModel.self) private var model
    let me: Me

    private var profile: ProfileStore { model.profile }

    var body: some View {
        let _ = Fluidez.hit("PushPrefsBlock")
        VStack(alignment: .leading, spacing: 8) {
            Text("Push")
                .font(.bsBody(16, .semibold))
                .foregroundStyle(BS.ink)
                .padding(.top, 6)
            Text("Elige qué avisos hacen sonar tu celular.")
                .font(.bsBody(13))
                .foregroundStyle(BS.inkDim)
            if profile.settings != nil {
                ForEach(Array(PushPrefRow.sections(role: me.role, ministries: me.ministries).enumerated()), id: \.offset) { _, section in
                if let title = section.title {
                    Text(title.uppercased())
                        .font(.bsLabel(10))
                        .tracking(1)
                        .foregroundStyle(BS.inkDim)
                        .padding(.top, 4)
                }
                VStack(spacing: 0) {
                    let rows = section.rows
                    ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                        if index > 0 { ProfileDivider() }
                        Toggle(isOn: Binding(
                            get: { profile.pushPref(row.field) },
                            set: { on in Task { await profile.setPushPref(row.field, on) } }
                        )) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.label)
                                    .font(.bsBody(16))
                                    .foregroundStyle(BS.ink)
                                Text(row.hint)
                                    .font(.bsBody(13))
                                    .foregroundStyle(BS.inkDim)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .toggleStyle(BrandToggleStyle())
                        .disabled(profile.savingPrefs.contains(row.field))
                        .staysBright()
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                    }
                }
                .profileCard()
                }
                ProfileLine(text: PushCopy.prefsFootnote, tone: BS.inkDim)
                if let line = profile.pushPrefsLine {
                    ProfileLine(text: line, tone: BS.warning)
                }
            } else if case .failed = profile.phase {
                EmptyView()
            } else {
                ProfileSkeletonRows(count: 2)
            }
        }
    }
}

// MARK: Correos (D6)

private struct EmailPrefsBlock: View {
    @Environment(AppModel.self) private var model
    let me: Me

    private var profile: ProfileStore { model.profile }

    var body: some View {
        let _ = Fluidez.hit("EmailPrefsBlock")
        VStack(alignment: .leading, spacing: 8) {
            Text("Correos")
                .font(.bsBody(16, .semibold))
                .foregroundStyle(BS.ink)
                .padding(.top, me.asksForNotifications ? 6 : 0)
            Text("Elige qué avisos quieres recibir por correo.")
                .font(.bsBody(13))
                .foregroundStyle(BS.inkDim)
            if profile.settings != nil {
                VStack(spacing: 0) {
                    let rows = EmailPrefRow.visible(role: me.role)
                    ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                        if index > 0 { ProfileDivider() }
                        Toggle(isOn: Binding(
                            get: { profile.emailPref(row.field) },
                            set: { on in Task { await profile.setEmailPref(row.field, on) } }
                        )) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.label)
                                    .font(.bsBody(16))
                                    .foregroundStyle(BS.ink)
                                Text(row.hint)
                                    .font(.bsBody(13))
                                    .foregroundStyle(BS.inkDim)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .toggleStyle(BrandToggleStyle())
                        .disabled(profile.savingPrefs.contains(row.field))
                        .staysBright()
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                    }
                }
                .profileCard()
                if let line = profile.prefsLine {
                    ProfileLine(text: line, tone: BS.warning)
                }
            } else if case .failed = profile.phase {
                EmptyView()
            } else {
                ProfileSkeletonRows(count: 3)
            }
        }
    }
}

// MARK: Calendario (D6, A1)

private struct CalendarBlock: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @State private var scope: Scope = .all
    @State private var howOpen = false
    @State private var confirmRotate = false
    @State private var copied = false
    @State private var downloading = false
    @State private var downloadLine: String?
    @State private var shared: SharedFile?

    enum Scope: Hashable { case all, mine }

    private var profile: ProfileStore { model.profile }

    var body: some View {
        let _ = Fluidez.hit("CalendarBlock")
        switch profile.settings?.calendar {
        case .ready(let urls, let preview, let intro)?:
            ready(urls: urls, preview: preview, intro: intro ?? ProfileCopy.calendarIntro)
        case .unavailable(let message)?:
            ProfileLine(text: message, tone: BS.inkDim)
        case nil:
            EmptyView()
        }
    }

    private func ready(urls: FeedUrls, preview: Bool, intro: String) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(intro)
                .font(.bsBody(15))
                .foregroundStyle(BS.inkMuted)
                .fixedSize(horizontal: false, vertical: true)
            BrandSegments(
                segments: [
                    BrandSegments<Scope>.Segment(value: .all, label: "Todos"),
                    BrandSegments<Scope>.Segment(value: .mine, label: "Solo los míos"),
                ],
                selection: $scope
            )
            .accessibilityLabel("Qué servicios incluir")
            VStack(spacing: 0) {
                ProfileRow(title: "Apple Calendar", value: "Suscribirme en este iPhone", icon: "calendar.badge.plus") {
                    open(scope == .all ? urls.webcalAll : urls.webcalMine)
                }
                ProfileDivider()
                ProfileRow(title: "Google Calendar", value: "Abre la suscripción en Google", icon: "globe") {
                    open(scope == .all ? urls.googleAll : urls.googleMine)
                }
                ProfileDivider()
                ProfileRow(
                    title: copied ? ProfileCopy.feedCopied : "Copiar enlace",
                    value: "Para cualquier otro calendario",
                    icon: copied ? "checkmark" : "doc.on.doc"
                ) {
                    UIPasteboard.general.string = scope == .all ? urls.all : urls.mine
                    copied = true
                }
                ProfileDivider()
                ProfileRow(
                    title: "Descargar mis servicios (.ics)",
                    value: "Una sola vez, sin suscribirte",
                    icon: "square.and.arrow.down",
                    busy: downloading
                ) {
                    Task { await download() }
                }
            }
            .profileCard()
            .haptic(.toggle, trigger: copied) { _, now in now }
            .task(id: copied) {
                guard copied else { return }
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                if !Task.isCancelled { copied = false }
            }
            if let downloadLine {
                ProfileLine(text: downloadLine, tone: downloadLine == ProfileCopy.icsEmpty ? BS.inkMuted : BS.warning)
            }
            if preview {
                ProfileLine(
                    text: "Estás en dev: Google y Apple no pueden suscribirse a este enlace (dev está protegido). Solo sirve «Copiar enlace» para probarlo. Ojo: dev y producción comparten datos, así que «Generar un enlace nuevo» aquí también cambia tu enlace de producción.",
                    tone: BS.warning
                )
            }
            VStack(alignment: .leading, spacing: 8) {
                Button {
                    withAnimation(Motion.move) { howOpen.toggle() }
                } label: {
                    HStack(spacing: 6) {
                        Text("¿Cómo funciona?")
                        Image(systemName: "chevron.down")
                            .font(.system(size: 11, weight: .semibold))
                            .rotationEffect(.degrees(howOpen ? 180 : 0))
                    }
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.accent)
                    .frame(minHeight: 44)
                }
                .buttonStyle(PressStyle())
                .accessibilityAddTraits(howOpen ? .isSelected : [])
                if howOpen {
                    Text("En el iPhone, «Suscribirme» agrega el calendario a la app Calendario y se actualiza solo. Google Calendar se agrega desde una computadora (calendar.google.com); después aparece también en tu celular. Google revisa los cambios cada varias horas; el iPhone, más seguido. «Solo los míos» trae únicamente donde te toca servir, en todos tus ministerios. El enlace es personal: quien lo tenga ve lo mismo que tú, así que no lo compartas. Si antes descargaste tus servicios, borra esos eventos para no verlos dos veces.")
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                        .fixedSize(horizontal: false, vertical: true)
                        .transition(.opacity)
                }
                Button {
                    confirmRotate = true
                } label: {
                    HStack(spacing: 8) {
                        Text(profile.feedBusy ? "Generando…" : "Generar un enlace nuevo")
                        if profile.feedBusy { ProgressView() }
                    }
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.accent)
                    .frame(minHeight: 44)
                }
                .buttonStyle(PressStyle())
                .disabled(profile.feedBusy)
                .staysBright(profile.feedBusy)
                if let line = profile.feedLine {
                    ProfileLine(text: line, tone: line == ProfileCopy.feedRotated ? BS.positive : BS.warning)
                }
            }
        }
        .confirmationDialog("¿Generar un enlace nuevo?", isPresented: $confirmRotate, titleVisibility: .visible) {
            Button("Generar enlace nuevo", role: .destructive) {
                Task { await profile.rotateFeed() }
            }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text("El enlace actual dejará de funcionar y tu calendario dejará de actualizarse hasta que te suscribas con el nuevo. Úsalo si compartiste el enlace por error.")
        }
        .sheet(item: $shared) { file in
            ActivityView(items: [file.url])
                .presentationDetents([.medium, .large])
        }
    }

    private func open(_ address: String) {
        guard let url = URL(string: address) else { return }
        openURL(url)
    }

    private func download() async {
        guard !downloading else { return }
        downloading = true
        downloadLine = nil
        defer { downloading = false }
        switch await profile.downloadICS() {
        case .file(let url): shared = SharedFile(url: url)
        case .empty: downloadLine = ProfileCopy.icsEmpty
        case .failed: downloadLine = ProfileCopy.icsFailed
        }
    }
}

struct SharedFile: Identifiable {
    let url: URL
    var id: String { url.absoluteString }
}

/// The system share sheet (Calendario «Guardar en Archivos», AirDrop…).
struct ActivityView: UIViewControllerRepresentable {
    let items: [Any]

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

// MARK: Apariencia (D7)

private struct AppearanceBlock: View {
    @Environment(AppModel.self) private var model

    private var profile: ProfileStore { model.profile }

    var body: some View {
        let _ = Fluidez.hit("AppearanceBlock")
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Tema")
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.ink)
                BrandSegments(
                    segments: ThemePref.allCases.map { BrandSegments<ThemePref>.Segment(value: $0, label: $0.label) },
                    selection: Binding(
                        get: { profile.theme },
                        set: { choice in Task { await profile.chooseTheme(choice) } }
                    )
                )
                ProfileLine(text: profile.themeLine ?? ProfileCopy.themeFootnote, tone: profile.themeLine == nil ? BS.inkDim : BS.warning)
            }
            VStack(alignment: .leading, spacing: 8) {
                Text("Tamaño de texto")
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.ink)
                BrandSegments(
                    segments: TextSize.allCases.map { BrandSegments<TextSize>.Segment(value: $0, label: $0.label) },
                    selection: Binding(
                        get: { profile.textSize },
                        set: { profile.chooseTextSize($0) }
                    )
                )
                ProfileLine(text: ProfileCopy.textSizeFootnote, tone: BS.inkDim)
            }
        }
    }
}

/// The person's theme on the windows too (D7), so what UIKit presents (the share sheet, the camera,
/// the sign-in page) follows it, not only SwiftUI's views.
enum WindowAppearance {
    @MainActor
    static func apply(_ theme: ThemePref) {
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            for window in scene.windows {
                window.overrideUserInterfaceStyle = theme.interfaceStyle
            }
        }
    }
}

// MARK: Dispositivos (D8, A2)

private struct DevicesBlock: View {
    @Environment(AppModel.self) private var model
    let closed: (String) -> Void
    @State private var confirming: ConnectedDevice?

    private var profile: ProfileStore { model.profile }

    var body: some View {
        let _ = Fluidez.hit("DevicesBlock")
        VStack(alignment: .leading, spacing: 8) {
            Text("Dispositivos conectados")
                .font(.bsBody(16, .semibold))
                .foregroundStyle(BS.ink)
                .padding(.top, 6)
            if let devices = profile.settings?.devices {
                VStack(spacing: 0) {
                    ForEach(Array(devices.enumerated()), id: \.element.id) { index, device in
                        if index > 0 { ProfileDivider() }
                        row(device)
                    }
                }
                .profileCard()
            } else {
                ProfileLine(text: ProfileCopy.devicesUnavailable, tone: BS.inkDim)
            }
            if let line = profile.deviceLine {
                ProfileLine(text: line, tone: BS.warning)
            }
        }
        .confirmationDialog(
            "¿Cerrar la sesión en ese dispositivo?",
            isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }),
            titleVisibility: .visible,
            presenting: confirming
        ) { device in
            Button("Cerrar sesión ahí", role: .destructive) {
                Task {
                    if await profile.closeDevice(device.id) { closed(ProfileCopy.deviceClosed) }
                }
            }
            Button("Cancelar", role: .cancel) {}
        } message: { _ in
            Text("Esa app tendrá que volver a entrar.")
        }
    }

    private func row(_ device: ConnectedDevice) -> some View {
        HStack(alignment: .center, spacing: 12) {
            Image(systemName: Self.icon(device))
                .font(.system(size: 15))
                .foregroundStyle(BS.accent)
                .frame(width: 32, height: 32)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
            VStack(alignment: .leading, spacing: 2) {
                Text(device.current ? Self.thisDevice : "App Backstage — \(Self.platform(device))")
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.ink)
                Text(Self.dates(device))
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 4)
            if device.current {
                Text("En uso")
                    .font(.bsBody(13, .semibold))
                    .foregroundStyle(BS.positive)
            } else if profile.closingDevice == device.id {
                ProgressView()
            } else {
                Button("Cerrar sesión ahí") { confirming = device }
                    .buttonStyle(WordButtonStyle())
                    .font(.bsBody(14, .semibold))
                    .foregroundStyle(BS.accent)
                    .frame(minHeight: 44)
                    .disabled(profile.closingDevice != nil)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }

    @MainActor static var thisDevice: String {
        // A Mac Catalyst app scaled to match iPad reports the iPad idiom (IP2).
        if ProcessInfo.processInfo.isMacCatalystApp { return "Esta Mac" }
        return UIDevice.current.userInterfaceIdiom == .pad ? "Este iPad" : "Este iPhone"
    }

    static func platform(_ device: ConnectedDevice) -> String {
        switch device.platform {
        case "ios": "iPhone, iPad o Mac"
        case "android": "Android"
        default: "dispositivo"
        }
    }

    static func icon(_ device: ConnectedDevice) -> String {
        device.platform == "android" ? "smartphone" : "iphone"
    }

    /// The web's line: «Desde el 2 de noviembre de 2026 · último uso el 9 de diciembre de 2026».
    static func dates(_ device: ConnectedDevice) -> String {
        let since = ProfileDates.day(device.createdAt).map { "Desde el \($0)" } ?? "Fecha desconocida"
        guard let used = ProfileDates.day(device.lastUsedAt) else { return since }
        return "\(since) · último uso el \(used)"
    }
}

// MARK: Edit sheets (D3)

/// «Volver a entrar» inside an edit sheet: the visible-tap sign-in, never a phase change. What the
/// person typed stays; the sheet decides what to clear.
struct ReauthCard: View {
    @Environment(AppModel.self) private var model
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    let reason: String
    let renewed: () -> Void
    @Binding var line: ProfileLineText?
    @State private var busy = false

    var body: some View {
        let _ = Fluidez.hit("ReauthCard")
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "lock.shield")
                    .font(.system(size: 15))
                    .foregroundStyle(BS.accent)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
                Text(reason)
                    .font(.bsBody(15))
                    .foregroundStyle(BS.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Button {
                Task { await reauthenticate() }
            } label: {
                if busy { ProgressView().tint(BS.onBrand) } else { Text(ProfileCopy.reauthAction) }
            }
            .buttonStyle(BrandButtonStyle())
            .disabled(busy)
            .staysBright(busy)
        }
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.accent.opacity(0.05)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.accent.opacity(0.25), lineWidth: 1))
    }

    private func reauthenticate() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        switch await model.reauthenticate(using: webAuthenticationSession) {
        case .renewed:
            line = .init(text: ProfileCopy.reauthDone, good: true)
            renewed()
        case .otherAccount:
            line = .init(text: ProfileCopy.reauthOtherAccount, good: false)
        case .notCompleted:
            line = .init(text: ProfileCopy.reauthNotCompleted, good: false)
        }
    }
}

struct ProfileLineText: Equatable {
    let text: String
    let good: Bool
}

private struct AliasSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let done: (String) -> Void
    @State private var alias = ""
    @State private var saving = false
    @State private var line: ProfileLineText?
    @FocusState private var focused: Bool

    var body: some View {
        let _ = Fluidez.hit("AliasSheet")
        ProfileEditScaffold(title: "Alias", saving: saving, canSave: !saving, save: { Task { await save() } }) {
            FloatingField("Alias", hint: "Cómo te ve el equipo. Vacío usa tu nombre.", example: "Tu alias", text: alias) { prompt in
                TextField("Tu alias", text: $alias, prompt: prompt)
                    .textContentType(.nickname)
                    .focused($focused)
                    .submitLabel(.done)
                    .onSubmit { Task { await save() } }
            }
            if let line { ProfileLine(text: line.text, tone: line.good ? BS.positive : BS.warning) }
        }
        .onAppear {
            alias = model.profile.settings?.alias ?? ""
            focused = true
        }
    }

    private func save() async {
        guard !saving else { return }
        saving = true
        defer { saving = false }
        switch await model.profile.saveAlias(alias.trimmingCharacters(in: .whitespacesAndNewlines)) {
        case .saved:
            done("Alias guardado.")
            dismiss()
        case .refused(let text):
            line = .init(text: text, good: false)
        case .reauthRequired, .failed:
            line = .init(text: ProfileCopy.notSaved, good: false)
        }
    }
}

private struct EmailSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let done: (String) -> Void
    @State private var email = ""
    @State private var saving = false
    @State private var needsReauth = false
    @State private var line: ProfileLineText?
    @FocusState private var focused: Bool

    private var trimmed: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var unchanged: Bool { trimmed.lowercased() == (model.profile.settings?.email ?? "").lowercased() }

    var body: some View {
        let _ = Fluidez.hit("EmailSheet")
        ProfileEditScaffold(title: "Correo", saving: saving, canSave: !saving && !trimmed.isEmpty && !unchanged, save: { Task { await save() } }) {
            if needsReauth {
                ReauthCard(reason: ProfileCopy.reauthEmail, renewed: { needsReauth = false }, line: $line)
            }
            FloatingField("Correo", hint: "Con este correo entras y te llegan los avisos.", example: "tu@correo.com", text: email) { prompt in
                TextField("tu@correo.com", text: $email, prompt: prompt)
                    .textContentType(.emailAddress)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .focused($focused)
                    .submitLabel(.done)
                    .onSubmit { Task { await save() } }
            }
            if let line { ProfileLine(text: line.text, tone: line.good ? BS.positive : BS.warning) }
        }
        .onAppear {
            email = model.profile.settings?.email ?? ""
            needsReauth = !model.profile.signedInRecently()
            if !needsReauth { focused = true }
        }
    }

    private func save() async {
        guard !saving, !trimmed.isEmpty, !unchanged else { return }
        saving = true
        defer { saving = false }
        switch await model.profile.saveEmail(trimmed) {
        case .saved:
            done("Correo actualizado.")
            dismiss()
        case .reauthRequired:
            needsReauth = true
            line = .init(text: ProfileCopy.reauthNeeded, good: false)
        case .refused(let text):
            line = .init(text: text, good: false)
        case .failed:
            line = .init(text: ProfileCopy.notSaved, good: false)
        }
    }
}

private struct PasswordSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let done: (String) -> Void
    @State private var current = ""
    @State private var next = ""
    @State private var confirm = ""
    @State private var saving = false
    @State private var needsReauth = false
    @State private var line: ProfileLineText?

    private var hasPassword: Bool { model.profile.settings?.hasPassword ?? false }
    private var filled: Bool { !next.isEmpty && !confirm.isEmpty && (!hasPassword || !current.isEmpty) }

    var body: some View {
        let _ = Fluidez.hit("PasswordSheet")
        ProfileEditScaffold(
            title: hasPassword ? "Cambiar contraseña" : "Establecer contraseña",
            saving: saving,
            canSave: !saving && filled,
            save: { Task { await save() } }
        ) {
            if needsReauth {
                ReauthCard(reason: ProfileCopy.reauthPassword, renewed: renewed, line: $line)
            }
            Text(hasPassword
                ? "Para entrar con tu correo. Tu sesión actual no se cierra."
                : "Establece una contraseña para iniciar sesión con tu correo además de Google.")
                .font(.bsBody(14))
                .foregroundStyle(BS.inkMuted)
                .fixedSize(horizontal: false, vertical: true)
            if hasPassword {
                FloatingField("Contraseña actual", text: current) { prompt in
                    SecureField("Contraseña actual", text: $current, prompt: prompt)
                        .textContentType(.password)
                }
            }
            FloatingField("Nueva contraseña", hint: "Mín. 8 caracteres", text: next) { prompt in
                SecureField("Nueva contraseña", text: $next, prompt: prompt)
                    .textContentType(.newPassword)
            }
            FloatingField("Confirmar contraseña", text: confirm) { prompt in
                SecureField("Repetir contraseña", text: $confirm, prompt: prompt)
                    .textContentType(.newPassword)
            }
            if let line { ProfileLine(text: line.text, tone: line.good ? BS.positive : BS.warning) }
        }
        .onAppear { needsReauth = !model.profile.signedInRecently() }
    }

    /// D3: after a re-entry the password fields are cleared (the person types them again).
    private func renewed() {
        needsReauth = false
        current = ""
        next = ""
        confirm = ""
    }

    private func save() async {
        guard !saving, filled else { return }
        guard next.count >= 8 else {
            line = .init(text: ProfileCopy.passwordTooShort, good: false)
            return
        }
        guard next == confirm else {
            line = .init(text: ProfileCopy.passwordMismatch, good: false)
            return
        }
        saving = true
        defer { saving = false }
        switch await model.profile.changePassword(current: hasPassword ? current : nil, next: next) {
        case .saved:
            done(ProfileCopy.passwordChanged)
            dismiss()
        case .reauthRequired:
            needsReauth = true
            line = .init(text: ProfileCopy.reauthNeeded, good: false)
        case .refused(let text):
            line = .init(text: text, good: false)
        case .failed:
            line = .init(text: ProfileCopy.notSaved, good: false)
        }
    }
}

// MARK: Eliminar mi cuenta (AD1 D5)

/// What goes and what stays, then the alert. The screen's button only opens the alert; only the alert's
/// «Eliminar» sends. After a «Volver a entrar» that worked the alert comes back, and nothing is sent until its
/// «Eliminar» is tapped again.
private struct DeleteAccountSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var reauthLine: ProfileLineText?

    private var profile: ProfileStore { model.profile }

    var body: some View {
        let _ = Fluidez.hit("DeleteAccountSheet")
        NavigationStack {
            ScrollView {
                AccountDeletionContent(state: profile.deletion, ask: { profile.askToDelete() }) {
                    ReauthCard(reason: AccountDeletionCopy.reauth, renewed: renewed, line: $reauthLine)
                    if let reauthLine { ProfileLine(text: reauthLine.text, tone: reauthLine.good ? BS.positive : BS.warning) }
                }
                .padding(20)
            }
            .background(BS.base.ignoresSafeArea())
            .navigationTitle(AccountDeletionCopy.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(BS.base, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(AccountDeletionCopy.alertCancel) { dismiss() }
                        .disabled(profile.deletion.sending)
                }
            }
        }
        .interactiveDismissDisabled(profile.deletion.sending)
        .presentationDetents([.large])
        .alert(
            AccountDeletionCopy.alertTitle,
            isPresented: Binding(get: { profile.deletion.confirming }, set: { if !$0 { profile.cancelDelete() } })
        ) {
            Button(AccountDeletionCopy.alertConfirm, role: .destructive) {
                Task { await profile.confirmDelete() }
            }
            Button(AccountDeletionCopy.alertCancel, role: .cancel) { profile.cancelDelete() }
        } message: {
            Text(AccountDeletionCopy.alertMessage)
        }
        .onDisappear { profile.deletionClosed() }
    }

    /// D5 step 3: the alert again. Nothing is sent on its own.
    private func renewed() {
        reauthLine = nil
        profile.deleteReauthRenewed()
    }
}

/// The explanation and its one button, drawn from plain state, so the snapshot draws it without a model.
struct AccountDeletionContent<Reauth: View>: View {
    let state: AccountDeletionState
    let ask: () -> Void
    @ViewBuilder let reauth: Reauth

    var body: some View {
        let _ = Fluidez.hit("AccountDeletionContent")
        VStack(alignment: .leading, spacing: 18) {
            Text(AccountDeletionCopy.explanation)
                .font(.bsBody(16))
                .foregroundStyle(BS.ink)
                .fixedSize(horizontal: false, vertical: true)
            if state.needsReauth { reauth }
            if let line = state.line { ProfileLine(text: line, tone: BS.warning) }
            Button(role: .destructive, action: ask) {
                Group {
                    if state.sending {
                        ProgressView()
                    } else {
                        Text(state.offersRetry ? AccountDeletionCopy.retry : AccountDeletionCopy.button)
                    }
                }
                .font(.bsBody(17, .semibold))
                .foregroundStyle(BS.negative)
                .frame(maxWidth: .infinity, minHeight: 50)
                .overlay(Capsule().strokeBorder(BS.negative.opacity(0.4), lineWidth: 1))
                .contentShape(Capsule())
            }
            .buttonStyle(PressStyle())
            .disabled(state.sending || state.needsReauth)
            .staysBright(state.sending)
        }
    }
}

/// One edit sheet: a title, «Cancelar», «Guardar», the fields.
struct ProfileEditScaffold<Content: View>: View {
    @Environment(\.dismiss) private var dismiss
    let title: String
    let saving: Bool
    let canSave: Bool
    let save: () -> Void
    @ViewBuilder let content: Content

    var body: some View {
        let _ = Fluidez.hit("ProfileEditScaffold")
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) { content }
                    .padding(20)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(BS.base.ignoresSafeArea())
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(BS.base, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button("Guardar", action: save).disabled(!canSave)
                    }
                }
            }
        }
        .interactiveDismissDisabled(saving)
        .presentationDetents([.large])
    }
}

/// A field whose label stands where the words go and moves up, small, when the cursor comes or there is something
/// written. Only where every field is words: beside dates, menus and chips, which cannot do it, a form keeps `ProfileField`.
struct FloatingField<Field: View>: View {
    private let label: String
    private let hint: String?
    private let example: String?
    private let text: String
    private let field: (Text) -> Field
    @FocusState private var inside: Bool
    /// Over the words, for the small label: it grows with them.
    @ScaledMetric(relativeTo: .body) private var top: CGFloat = 23
    private let bottom: CGFloat = 9

    /// `text` is what is written now; `field` takes its prompt, which is empty: `example` is drawn here, because a prompt
    /// comes at once and would be read through the label on its way up.
    init(
        _ label: String, hint: String? = nil, example: String? = nil, text: String,
        @ViewBuilder field: @escaping (Text) -> Field
    ) {
        self.label = label
        self.hint = hint
        self.example = example
        self.text = text
        self.field = field
    }

    private var floats: Bool { inside || !text.isEmpty }
    /// A space, not nothing: with no prompt the field shows its own name under the label.
    private let prompt = Text(verbatim: " ")

    var body: some View {
        let _ = Fluidez.hit("FloatingField")
        VStack(alignment: .leading, spacing: 6) {
            // The box is always as tall as with the label up, so nothing below moves when it does.
            ZStack(alignment: .topLeading) {
                name
                if let example { sample(example) }
                field(prompt)
                    .font(.bsBody(17))
                    .foregroundStyle(BS.ink)
                    .focused($inside)
                    .padding(.top, top)
                    .padding(.bottom, bottom)
            }
            .padding(.horizontal, 12)
            .background { box }
            if let hint {
                Text(hint)
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
            }
        }
    }

    /// Before the field, so VoiceOver reads it first, as ever.
    private var name: some View {
        Text(label)
            .font(.bsBody(17))
            .foregroundStyle(floats ? BS.sheetTitle : BS.inkDim)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .scaleEffect(floats ? 0.72 : 1, anchor: .topLeading)
            .offset(y: floats ? 7 : (top + bottom) / 2)
            .allowsHitTesting(false)
            .animation(Motion.move, value: floats)
    }

    /// What it could say, once the label is out of its way; it leaves at once, before the label comes back.
    private func sample(_ example: String) -> some View {
        let shows = inside && text.isEmpty
        return Text(example)
            .font(.bsBody(17))
            .foregroundStyle(BS.inkDim)
            .lineLimit(1)
            .padding(.top, top)
            .padding(.bottom, bottom)
            .opacity(shows ? 1 : 0)
            .animation(shows ? Motion.afterMove : nil, value: shows)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    /// The whole box takes the cursor: the label is drawn above the line where the field itself is touched.
    private var box: some View {
        RoundedRectangle(cornerRadius: 12, style: .continuous)
            .fill(BS.card)
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.12), lineWidth: 1))
            .onTapGesture { inside = true }
            .accessibilityHidden(true)
    }
}

struct ProfileField<Field: View>: View {
    let label: String
    let hint: String?
    @ViewBuilder let field: Field

    var body: some View {
        let _ = Fluidez.hit("ProfileField")
        VStack(alignment: .leading, spacing: 6) {
            Text(label.uppercased())
                .font(.bsLabel(12))
                .tracking(12 * 0.22)
                .foregroundStyle(BS.sheetTitle)
            field
                .font(.bsBody(17))
                .foregroundStyle(BS.ink)
                .padding(12)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.12), lineWidth: 1))
            if let hint {
                Text(hint)
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
            }
        }
    }
}

// MARK: Pieces

private struct ProfileSection<Content: View>: View {
    let title: String
    @ViewBuilder let content: Content

    var body: some View {
        let _ = Fluidez.hit("ProfileSection")
        VStack(alignment: .leading, spacing: 12) {
            SheetTitle(text: title, hairline: true)
            content
        }
    }
}

/// A row of a profile card: a title, its value, a chevron when it opens something.
private struct ProfileRow: View {
    let title: String
    let value: String
    var detail: String?
    var icon: String?
    var busy = false
    let action: (() -> Void)?

    init(title: String, value: String, detail: String? = nil, icon: String? = nil, busy: Bool = false, action: (() -> Void)?) {
        self.title = title
        self.value = value
        self.detail = detail
        self.icon = icon
        self.busy = busy
        self.action = action
    }

    var body: some View {
        let _ = Fluidez.hit("ProfileRow")
        if let action {
            Button(action: action) { content(tappable: true) }
                .buttonStyle(CardPressStyle())
                .disabled(busy)
                .staysBright(busy)
        } else {
            content(tappable: false)
        }
    }

    private func content(tappable: Bool) -> some View {
        HStack(spacing: 12) {
            if let icon {
                Image(systemName: icon)
                    .font(.system(size: 15))
                    .foregroundStyle(BS.accent)
                    .contentTransition(.symbolEffect(.replace))
                    .animation(Motion.fade, value: icon)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.bsBody(icon == nil ? 13 : 16, icon == nil ? .regular : .semibold))
                    .foregroundStyle(icon == nil ? BS.inkDim : BS.ink)
                Text(value)
                    .font(.bsBody(icon == nil ? 17 : 13))
                    .foregroundStyle(icon == nil ? BS.ink : BS.inkDim)
                    .lineLimit(2)
                if let detail {
                    Text(detail)
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 4)
            if busy {
                ProgressView()
            } else if tappable {
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BS.inkDim)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// A row that takes something away for good («Eliminar mi cuenta»): red, and it only opens the next screen.
private struct ProfileDestructiveRow: View {
    let title: String
    let action: () -> Void

    var body: some View {
        let _ = Fluidez.hit("ProfileDestructiveRow")
        Button(role: .destructive, action: action) {
            HStack(spacing: 12) {
                Text(title)
                    .font(.bsBody(17, .semibold))
                    .foregroundStyle(BS.negative)
                Spacer(minLength: 4)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BS.inkDim)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
    }
}

private struct ProfileDivider: View {
    var body: some View {
        let _ = Fluidez.hit("ProfileDivider")
        Rectangle()
            .fill(BS.ink.opacity(0.08))
            .frame(height: 1)
            .padding(.leading, 14)
    }
}

struct ProfileLine: View {
    let text: String
    let tone: Color

    var body: some View {
        let _ = Fluidez.hit("ProfileLine")
        Text(text)
            .font(.bsBody(13))
            .foregroundStyle(tone)
            .fixedSize(horizontal: false, vertical: true)
    }
}

private struct ProfileSkeletonRows: View {
    let count: Int

    var body: some View {
        let _ = Fluidez.hit("ProfileSkeletonRows")
        VStack(alignment: .leading, spacing: 14) {
            ForEach(0..<count, id: \.self) { index in
                VStack(alignment: .leading, spacing: 6) {
                    SkeletonBlock(width: 70, height: 11)
                    SkeletonBlock(width: index.isMultiple(of: 2) ? 190 : 150, height: 15)
                }
            }
        }
        .padding(14)
        .profileCard()
    }
}

private struct ProfileLoadFailed: View {
    let line: String
    let retry: () -> Void

    var body: some View {
        let _ = Fluidez.hit("ProfileLoadFailed")
        VStack(alignment: .leading, spacing: 10) {
            ProfileLine(text: line, tone: BS.warning)
            Button(ProfileCopy.retry, action: retry)
                .buttonStyle(WordButtonStyle())
                .font(.bsBody(15, .semibold))
                .foregroundStyle(BS.accent)
                .frame(minHeight: 44)
        }
    }
}

private extension View {
    func profileCard() -> some View { cardSurface() }
}
