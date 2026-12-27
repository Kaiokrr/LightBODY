import Foundation
import UserNotifications
#if canImport(AlarmKit)
import ActivityKit
import AlarmKit
import SwiftUI
#endif

/// Rappels programmés sur l'iPhone. L'appli web envoie la liste des 7 prochains jours ; iOS les affiche même appli fermée.
enum Rappels {
  static func programmer(_ plan: [[String: Any]]) async {
    let c = UNUserNotificationCenter.current(), maintenant = Date().timeIntervalSince1970
    c.removeAllPendingNotificationRequests()
    let reveils = plan.filter { $0["alarm"] as? Bool == true }.compactMap { x -> (Date, String)? in
      guard let t = (x["t"] as? NSNumber)?.doubleValue, t / 1000 > maintenant + 1 else { return nil }
      return (Date(timeIntervalSince1970: t / 1000), x["title"] as? String ?? "Debout !")
    }
    let vrai = await Reveil.programmer(reveils)
    for x in plan.prefix(60) {
      guard let id = x["id"] as? String, let t = (x["t"] as? NSNumber)?.doubleValue else { continue }
      let quand = Date(timeIntervalSince1970: t / 1000)
      guard quand.timeIntervalSince1970 > maintenant + 1 else { continue }
      if vrai && x["alarm"] as? Bool == true { continue } // le vrai réveil s'en charge
      let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: quand)
      try? await c.add(UNNotificationRequest(identifier: id, content: contenu(x), trigger: UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)))
    }
  }

  static func essai(_ x: [String: Any]) async {
    try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "essai", content: contenu(x), trigger: UNTimeIntervalNotificationTrigger(timeInterval: 5, repeats: false)))
  }

  private static func contenu(_ x: [String: Any]) -> UNNotificationContent {
    let n = UNMutableNotificationContent(), ch = x["ch"] as? String ?? ""
    n.title = x["title"] as? String ?? "lightBODY"
    n.body = x["text"] as? String ?? ""
    n.sound = x["alarm"] as? Bool == true ? UNNotificationSound(named: UNNotificationSoundName("reveil.wav")) : .default
    n.threadIdentifier = ch
    n.categoryIdentifier = ch
    n.userInfo = ["act": x["act"] as? String ?? ""]
    return n
  }
}

/// Vrai réveil (iOS 26 et plus) : sonne même en silencieux. Sinon, la notification sonne 30 secondes.
enum Reveil {
  /// Renvoie vrai si le téléphone a accepté de vrais réveils.
  static func programmer(_ l: [(Date, String)]) async -> Bool {
    #if canImport(AlarmKit)
    if #available(iOS 26.0, *) { return await ReveilKit.programmer(l) }
    #endif
    return false
  }
}

#if canImport(AlarmKit)
@available(iOS 26.0, *)
struct ReveilInfos: AlarmMetadata {}

@available(iOS 26.0, *)
enum ReveilKit {
  static func programmer(_ l: [(Date, String)]) async -> Bool {
    let m = AlarmManager.shared
    for a in (try? m.alarms) ?? [] { try? m.cancel(id: a.id) }
    guard !l.isEmpty, (try? await m.requestAuthorization()) == .authorized else { return false }
    var ok = true
    for (quand, titre) in l {
      let stop = AlarmButton(text: "Arrêter", textColor: .white, systemImageName: "stop.circle")
      let vue = AlarmPresentation(alert: AlarmPresentation.Alert(title: LocalizedStringResource(stringLiteral: titre), stopButton: stop))
      let attributs = AlarmAttributes<ReveilInfos>(presentation: vue, metadata: ReveilInfos(), tintColor: .purple)
      do { _ = try await m.schedule(id: UUID(), configuration: .alarm(schedule: .fixed(quand), attributes: attributs)) } catch { ok = false }
    }
    return ok
  }
}
#endif
