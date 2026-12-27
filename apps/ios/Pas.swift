import CoreMotion
import Foundation
import UIKit

/// Pas des 8 derniers jours, lus dans le podomètre de l'iPhone (le téléphone les garde une semaine, même appli fermée).
enum Pas {
  private static let podometre = CMPedometer()

  static func etat() -> String {
    guard CMPedometer.isStepCountingAvailable() else { return "unavailable" }
    switch CMPedometer.authorizationStatus() {
    case .authorized: return "granted"
    case .notDetermined: return "default"
    default: return "denied"
    }
  }

  /// La première lecture fait apparaître la demande d'autorisation d'iOS.
  static func lire() async -> String {
    var jours: [String: Int] = [:]
    if CMPedometer.isStepCountingAvailable() {
      let cal = Calendar(identifier: .gregorian), f = DateFormatter(), minuit = cal.startOfDay(for: Date())
      f.calendar = cal; f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"
      for i in 0..<8 {
        guard let debut = cal.date(byAdding: .day, value: -i, to: minuit), let fin = cal.date(byAdding: .day, value: 1, to: debut) else { continue }
        if let n = await compter(debut, min(fin, Date())) { jours[f.string(from: debut)] = n } else if etat() != "granted" { break }
      }
    }
    let d: [String: Any] = ["st": etat(), "sante": "", "days": jours]
    return (try? JSONSerialization.data(withJSONObject: d)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
  }

  private static func compter(_ debut: Date, _ fin: Date) async -> Int? {
    await withCheckedContinuation { c in podometre.queryPedometerData(from: debut, to: fin) { d, _ in c.resume(returning: d?.numberOfSteps.intValue) } }
  }
}

/// Retours du moteur haptique.
@MainActor enum Toucher {
  private static let leger = UIImpactFeedbackGenerator(style: .light), moyen = UIImpactFeedbackGenerator(style: .medium), doux = UIImpactFeedbackGenerator(style: .soft), choix = UISelectionFeedbackGenerator(), avis = UINotificationFeedbackGenerator()

  static func jouer(_ quoi: String) {
    switch quoi {
    case "select": choix.selectionChanged()
    case "tick": doux.impactOccurred(intensity: 0.7)
    case "success": avis.notificationOccurred(.success)
    case "warn": avis.notificationOccurred(.warning)
    case "heavy": moyen.impactOccurred()
    default: leger.impactOccurred()
    }
  }
}
