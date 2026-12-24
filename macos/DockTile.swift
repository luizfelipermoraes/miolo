// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Loaded by the Dock when Miolo is kept there: shows the icon chosen in Settings while the app is closed.

import AppKit

@objc(MioloDockTile)
final class MioloDockTile: NSObject, NSDockTilePlugIn {
  static let appID = "io.github.felipemoraesdesign.bookbinder"
  var observer: NSObjectProtocol?

  /// Called with the tile when the app joins the Dock, and with nil when it leaves.
  func setDockTile(_ dockTile: NSDockTile?) {
    if let observer { DistributedNotificationCenter.default().removeObserver(observer) }
    observer = nil
    guard let dockTile else { return }
    show(on: dockTile)
    observer = DistributedNotificationCenter.default().addObserver(
      forName: Notification.Name(Self.appID + ".icon"), object: nil, queue: .main
    ) { [weak self] _ in self?.show(on: dockTile) }
  }

  func show(on dockTile: NSDockTile) {
    let id = Self.appID as CFString
    CFPreferencesAppSynchronize(id)
    let name = CFPreferencesCopyAppValue("icon" as CFString, id) as? String ?? "magenta"
    // Miolo.app/Contents/PlugIns/MioloDockTile.docktileplugin
    let contents = Bundle(for: Self.self).bundleURL.deletingLastPathComponent().deletingLastPathComponent()
    // no file for magenta: the Dock then draws the app's own icon
    let image = NSImage(contentsOf: contents.appendingPathComponent("Resources/AppIcon-\(name).icns"))
    dockTile.contentView = image.map { NSImageView(image: $0) }
    dockTile.display()
  }
}
