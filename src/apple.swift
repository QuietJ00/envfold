// Runs only on explicit request. Uses on-device macOS frameworks.
import Foundation
import AppKit
import Vision
import PDFKit
import ApplicationServices

var nodes = [[String: Any]]()
func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}
func add(_ role: String, _ label: String, _ state: String = "", _ actions: [String] = [], _ id: String? = nil) {
  if nodes.count >= 5000 { fail("More than 5000 nodes. Select a smaller source.") }
  nodes.append(["id": id ?? String(nodes.count), "role": role, "label": label, "state": state, "actions": actions])
}
func attribute(_ node: AXUIElement, _ key: String) -> AnyObject? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(node, key as CFString, &value) == .success else { return nil }
  return value
}
var visits = 0
func readTree(_ node: AXUIElement, _ path: String, _ depth: Int) {
  visits += 1
  if visits > 8000 || depth > 48 { fail("Accessibility tree too large") }
  let role = attribute(node, "AXRole") as? String ?? "AXElement"
  if attribute(node, "AXSubrole") as? String == "AXSecureTextField" { return }
  let label = ["AXTitle", "AXDescription", "AXHelp"].compactMap { attribute(node,$0) as? String }.first { !$0.isEmpty }
  let value = role == "AXStaticText" ? attribute(node,"AXValue") as? String : nil
  var actions: CFArray?
  AXUIElementCopyActionNames(node,&actions)
  let names = actions as? [String] ?? []
  let enabled = attribute(node,"AXEnabled") as? Bool ?? true
  if label != nil || value != nil || !names.isEmpty {
    add(role, label ?? value ?? role, enabled ? "" : "disabled", enabled ? names : [], path)
  }
  for (index,child) in (attribute(node,"AXChildren") as? [AXUIElement] ?? []).enumerated() {
    readTree(child, path+"."+String(index), depth+1)
  }
}
guard CommandLine.arguments.count == 3 else { fail("Expected mode and target") }
let mode = CommandLine.arguments[1], target = CommandLine.arguments[2]
let url = URL(fileURLWithPath: target)
switch mode {
case "desktop":
  guard AXIsProcessTrusted() else { fail("macOS Accessibility permission required for this terminal") }
  let selected = target == "@frontmost" ? NSWorkspace.shared.frontmostApplication : NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == target || $0.localizedName == target })
  guard let app = selected else { fail("App not running") }
  add("application",app.localizedName ?? "App","",[],"application")
  let root = AXUIElementCreateApplication(app.processIdentifier)
  AXUIElementSetMessagingTimeout(root, 2)
  guard let windows = attribute(root, "AXWindows") as? [AXUIElement], let window = windows.first else { fail("No accessible window") }
  readTree(window,"window",0)
case "ocr":
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.recognitionLanguages = ["ko-KR","en-US"]
  do { try VNImageRequestHandler(url:url).perform([request]) }
  catch { fail("Cannot read this image") }
  for item in request.results ?? [] {
    if let text = item.topCandidates(1).first?.string { add("text",text) }
  }
case "pdf":
  guard let pdf = PDFDocument(url:url), !pdf.isLocked else { fail("Cannot read PDF") }
  for page in 0..<pdf.pageCount {
    guard let p = pdf.page(at:page) else { continue }
    var lines: [String] = []
    var previous = CGRect.null
    for run in p.selection(for:p.bounds(for:.mediaBox))?.selectionsByLine() ?? [] {
      guard let text = run.string, !text.isEmpty else {continue}
      let box = run.bounds(for:p)
      let gap = box.minX - previous.maxX
      if !lines.isEmpty && abs(box.midY-previous.midY) < 1 && abs(gap) < 1 {
        lines[lines.count-1] += text
      } else { lines.append(text) }
      previous = box
    }
    if lines.isEmpty { add("page","Page \(page+1)","no text layer") }
    for (i,line) in lines.enumerated() {
      add("text",line,"",[],"\(page).\(i)")
    }
  }
default: fail("Unknown mode")
}
let frame: [String:Any] = ["schema":"envfold/source/1","nodes":nodes]
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject:frame, options:[.sortedKeys]))
