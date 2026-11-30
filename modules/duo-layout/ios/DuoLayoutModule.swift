import ExpoModulesCore
import UIKit

public class DuoLayoutModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DuoLayout")

    // Frames are in root-view points and include the region margins. Only
    // active regions are returned, so the list is empty on every device
    // without a sensor bar and on iOS < 27.1.
    AsyncFunction("getOcclusionRegions") { () -> [[String: Double]] in
      guard #available(iOS 27.1, *), let window = Self.keyWindow(), let view = window.rootViewController?.view else {
        return []
      }
      return view.reservedRegions(kind: .occlusion).map { region in
        [
          "x": region.frame.minX,
          "y": region.frame.minY,
          "width": region.frame.width,
          "height": region.frame.height,
          "marginTop": region.margins.top,
          "marginLeft": region.margins.left,
          "marginBottom": region.margins.bottom,
          "marginRight": region.margins.right,
        ]
      }
    }.runOnQueue(.main)
  }

  private static func keyWindow() -> UIWindow? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let windows = scenes.flatMap { $0.windows }
    return windows.first { $0.isKeyWindow } ?? windows.first
  }
}
