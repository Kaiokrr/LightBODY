import AVFoundation
import SwiftUI
import UIKit
import UserNotifications
import WebKit

// Coquille iPhone de lightBODY : affiche l'appli web et lui ajoute rappels, appareil photo, partage et fichiers.
let SITE = URL(string: "https://kaiokrr.github.io/LightBODY/")!
let VERSION = 2

@main
struct LightBodyApp: App {
  @UIApplicationDelegateAdaptor(Delegue.self) var delegue
  var body: some Scene {
    WindowGroup { Ecran().ignoresSafeArea().background(Color("Fond").ignoresSafeArea()) }
  }
}

struct Ecran: UIViewControllerRepresentable {
  func makeUIViewController(context: Context) -> EcranWeb { EcranWeb() }
  func updateUIViewController(_ c: EcranWeb, context: Context) {}
}

final class Delegue: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
  static var aOuvrir: String?

  func application(_ app: UIApplication, didFinishLaunchingWithOptions o: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    let c = UNUserNotificationCenter.current()
    c.delegate = self
    c.setNotificationCategories([UNNotificationCategory(identifier: "meals", actions: [UNNotificationAction(identifier: "scan", title: "Scanner", options: [.foreground]), UNNotificationAction(identifier: "plustard", title: "Dans 30 min", options: [])], intentIdentifiers: [])])
    return true
  }

  func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification) async -> UNNotificationPresentationOptions { [.banner, .sound, .list] }

  func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse) async {
    let contenu = r.notification.request.content
    if r.actionIdentifier == "plustard" {
      try? await c.add(UNNotificationRequest(identifier: "plustard", content: contenu, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 1800, repeats: false)))
      return
    }
    let act = r.actionIdentifier == "scan" ? "scan" : contenu.userInfo["act"] as? String ?? ""
    await MainActor.run {
      if let e = EcranWeb.actuel, e.pret { e.ouvrir(act) } else { Delegue.aOuvrir = act }
    }
  }
}

final class EcranWeb: UIViewController, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler {
  static weak var actuel: EcranWeb?
  var pret = false
  private var web: WKWebView!
  private var jour = UserDefaults.standard.bool(forKey: "jour")
  private var panne: UIStackView?

  override var preferredStatusBarStyle: UIStatusBarStyle { jour ? .darkContent : .lightContent }

  override func viewDidLoad() {
    super.viewDidLoad()
    EcranWeb.actuel = self
    Task { await charger() }
    NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      UNUserNotificationCenter.current().removeAllDeliveredNotifications()
      Task { await self?.direEtat(silencieux: true) }
    }
  }

  private func charger() async {
    let c = WKWebViewConfiguration()
    c.allowsInlineMediaPlayback = true
    c.mediaTypesRequiringUserActionForPlayback = []
    c.limitsNavigationsToAppBoundDomains = true // active le mode hors ligne (service worker) et une mémoire durable
    c.applicationNameForUserAgent = "lightBODY/\(VERSION)"
    let etat = await etatNotif()
    c.userContentController.addUserScript(WKUserScript(source: "window.__LB={os:'ios',v:\(VERSION),notif:'\(etat)'};", injectionTime: .atDocumentStart, forMainFrameOnly: true))
    c.userContentController.add(self, name: "lb")
    web = WKWebView(frame: view.bounds, configuration: c)
    web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    web.uiDelegate = self
    web.navigationDelegate = self
    web.scrollView.contentInsetAdjustmentBehavior = .never // la page gère elle-même l'encoche et la barre du bas
    web.isOpaque = false
    fond(UserDefaults.standard.string(forKey: "fond") ?? "#0b0814")
    view.addSubview(web)
    web.load(URLRequest(url: SITE))
  }

  private func fond(_ hex: String) {
    guard let u = couleur(hex) else { return }
    view.backgroundColor = u
    web?.backgroundColor = u
    web?.scrollView.backgroundColor = u
    web?.underPageBackgroundColor = u
  }

  private func couleur(_ hex: String) -> UIColor? {
    guard hex.hasPrefix("#"), hex.count == 7, let n = Int(hex.dropFirst(), radix: 16) else { return nil }
    return UIColor(red: CGFloat(n >> 16 & 255) / 255, green: CGFloat(n >> 8 & 255) / 255, blue: CGFloat(n & 255) / 255, alpha: 1)
  }

  func js(_ code: String) { web?.evaluateJavaScript(code, completionHandler: nil) }
  func ouvrir(_ act: String) { js("window.lbOpen && lbOpen('\(act.filter { $0.isLetter })')") }

  private func etatNotif() async -> String {
    switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
    case .notDetermined: return "default"
    case .denied: return "denied"
    default: return "granted"
    }
  }

  private func direEtat(silencieux: Bool) async {
    let e = await etatNotif()
    js(silencieux ? "window.__LB && (window.__LB.notif='\(e)')" : "window.lbNotif && lbNotif('\(e)')")
  }

  // MARK: commandes envoyées par l'appli web

  func userContentController(_ u: WKUserContentController, didReceive m: WKScriptMessage) {
    guard m.frameInfo.isMainFrame, m.frameInfo.securityOrigin.host == SITE.host, let b = m.body as? [String: Any], let c = b["c"] as? String else { return }
    let brut = (b["d"] as? String)?.data(using: .utf8) ?? Data()
    let valeur = try? JSONSerialization.jsonObject(with: brut, options: .fragmentsAllowed), d = valeur as? [String: Any] ?? [:]
    switch c {
    case "ready":
      pret = true
      if let a = Delegue.aOuvrir { Delegue.aOuvrir = nil; ouvrir(a) }
    case "colors":
      let bg = d["bg"] as? String ?? "#0b0814"
      jour = d["day"] as? Bool ?? false
      UserDefaults.standard.set(bg, forKey: "fond")
      UserDefaults.standard.set(jour, forKey: "jour")
      fond(bg)
      setNeedsStatusBarAppearanceUpdate()
    case "ask":
      Task {
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
        await direEtat(silencieux: false)
      }
    case "plan": Rappels.recevoir(valeur as? [[String: Any]] ?? [])
    case "test": Task { await Rappels.essai(d) }
    case "settings": if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
    case "haptic": Toucher.jouer(valeur as? String ?? "")
    case "steps", "stepsask":
      if c == "stepsask", Pas.etat() == "denied", let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u); return }
      if c == "steps", Pas.etat() == "default" { return } // la demande d'iOS n'apparaît que si tu touches le bouton
      Task { let x = await Pas.lire(); js("window.lbSteps && lbSteps(\(x))") }
    case "open": if let s = d["url"] as? String, let u = URL(string: s), u.scheme == "https" { UIApplication.shared.open(u) }
    case "share": partager([d["text"] as? String ?? ""])
    case "save":
      let nom = (d["name"] as? String ?? "lightbody.json").replacingOccurrences(of: "/", with: "-")
      let f = FileManager.default.temporaryDirectory.appendingPathComponent(nom)
      if (try? (d["text"] as? String ?? "").write(to: f, atomically: true, encoding: .utf8)) != nil { partager([f]) }
    default: break
    }
  }

  private func partager(_ quoi: [Any]) {
    let a = UIActivityViewController(activityItems: quoi, applicationActivities: nil)
    a.popoverPresentationController?.sourceView = view
    a.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
    present(a, animated: true)
  }

  // MARK: page web

  func webView(_ w: WKWebView, decidePolicyFor n: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let u = n.request.url, n.targetFrame?.isMainFrame ?? true else { return decisionHandler(.allow) }
    if u.host == SITE.host, u.path.hasPrefix("/LightBODY"), !u.path.contains("/installer") { return decisionHandler(.allow) }
    if u.scheme == "about" || u.scheme == "blob" { return decisionHandler(.allow) }
    if u.scheme == "https" { UIApplication.shared.open(u) }
    decisionHandler(.cancel)
  }

  func webView(_ w: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    decisionHandler(o.host == SITE.host && type == .camera ? .grant : .deny) // iOS demande quand même une fois l'accès à la caméra
  }

  func webView(_ w: WKWebView, requestDeviceOrientationAndMotionPermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    decisionHandler(o.host == SITE.host ? .grant : .deny) // le ciel de l'accueil suit l'inclinaison
  }

  func webView(_ w: WKWebView, didFinish n: WKNavigation!) { panne?.removeFromSuperview(); panne = nil; essai() }
  func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { if (e as NSError).code != NSURLErrorCancelled { sansReseau() } }
  func webViewWebContentProcessDidTerminate(_ w: WKWebView) { pret = false; w.reload() }

  /// Tout premier lancement sans réseau (ensuite l'appli marche hors ligne).
  private func sansReseau() {
    guard panne == nil else { return }
    let t = UILabel(), s = UILabel(), b = UIButton(type: .system)
    t.text = "Pas de connexion"; t.font = .boldSystemFont(ofSize: 22); t.textColor = .white
    s.text = "Il faut internet une seule fois, au premier lancement."; s.font = .systemFont(ofSize: 16); s.textColor = .lightGray; s.numberOfLines = 0; s.textAlignment = .center
    b.setTitle("Réessayer", for: .normal); b.titleLabel?.font = .boldSystemFont(ofSize: 17)
    b.addAction(UIAction { [weak self] _ in self?.panne?.removeFromSuperview(); self?.panne = nil; self?.web.load(URLRequest(url: SITE)) }, for: .touchUpInside)
    let p = UIStackView(arrangedSubviews: [t, s, b])
    p.axis = .vertical; p.alignment = .center; p.spacing = 14; p.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(p)
    NSLayoutConstraint.activate([p.centerYAnchor.constraint(equalTo: view.centerYAnchor), p.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 32), p.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -32)])
    panne = p
  }

  private func essai() {
    #if ESSAI
    // version de test (simulateur) : exécute le script passé dans l'environnement et écrit le résultat
    guard let code = ProcessInfo.processInfo.environment["LBJS"] else { return }
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .provisional]) { _, _ in } // sans fenêtre à valider
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
      self.web.callAsyncJavaScript(code, arguments: [:], in: nil, in: .page) { r in
        let f = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("essai.txt")
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
          UNUserNotificationCenter.current().getPendingNotificationRequests { l in try? "\(r)\nrappels en attente : \(l.count)\n\(l.prefix(6).map { "\($0.identifier) | \($0.content.title) | \($0.content.body)" }.joined(separator: "\n"))".write(to: f, atomically: true, encoding: .utf8) }
        }
      }
    }
    #endif
  }
}
