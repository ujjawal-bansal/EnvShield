// Optional on-device client. Standard output is reserved for MCP messages.
import Foundation
import FoundationModels

enum DemoError: Error { case protocolError, scopeMismatch, toolFailure }

// Tool calls may run concurrently. Serialize complete request/reply pairs on the
// pipe so one tool cannot consume another tool's response.
actor DemoBridge {
  private var nextID = 0

  private func send(_ message: [String: Any]) throws {
    var data = try JSONSerialization.data(withJSONObject: message)
    data.append(10)
    try FileHandle.standardOutput.write(contentsOf: data)
  }

  private func request(_ method: String, _ params: [String: Any]) throws -> [String: Any] {
    nextID += 1
    try send(["jsonrpc": "2.0", "id": nextID, "method": method, "params": params])
    guard let line = readLine(),
      let reply = try JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
      reply["jsonrpc"] as? String == "2.0", reply["id"] as? Int == nextID,
      let result = reply["result"] as? [String: Any]
    else {
      throw DemoError.protocolError
    }
    return result
  }

  func connect() throws {
    let version = "2025-11-25"
    let hello = try request(
      "initialize",
      [
        "protocolVersion": version, "capabilities": [:] as [String: String],
        "clientInfo": ["name": "envshield-apple-demo", "version": "1"],
      ])
    guard hello["protocolVersion"] as? String == version else { throw DemoError.protocolError }
    try send(["jsonrpc": "2.0", "method": "notifications/initialized"])
    let list = try request("tools/list", [:])
    guard let tools = list["tools"] as? [[String: Any]],
      Set(tools.compactMap { $0["name"] as? String }) == [
        "session_status", "list_references", "check_reference", "check_permission",
        "payment_status", "list_orders",
      ]
    else { throw DemoError.scopeMismatch }
  }

  func lookup(_ tool: String, key: String, value: Int) throws -> String {
    let result = try request("tools/call", ["name": tool, "arguments": [key: value]])
    guard result["isError"] as? Bool != true,
      let content = result["content"] as? [[String: String]], content.count == 1,
      content[0]["type"] == "text", let text = content[0]["text"],
      let structured = result["structuredContent"] as? NSDictionary,
      let decoded = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? NSDictionary,
      decoded == structured
    else {
      throw DemoError.toolFailure
    }
    return text
  }
}

// Only the two synthetic lookups enter the model's context.
struct Lookup: Tool {
  let bridge: DemoBridge
  let name: String
  let description: String
  let key: String
  let range: ClosedRange<Int>

  var parameters: GenerationSchema {
    GenerationSchema(
      type: GeneratedContent.self,
      properties: [
        .init(name: key, type: Int.self, guides: [.range(range)])
      ])
  }

  func call(arguments: GeneratedContent) async throws -> String {
    let value = try arguments.value(Int.self, forProperty: key)
    guard range.contains(value) else { throw DemoError.toolFailure }
    return try await bridge.lookup(name, key: key, value: value)
  }
}

@main
struct AppleDemo {
  // Report only known categories. Framework errors can include the prompt,
  // model output, or local paths. None of those belong on the MCP pipe.
  static func failureCode(_ error: Error) -> Int32 {
    if error is DemoError { return 3 }
    if error is LanguageModelSession.ToolCallError { return 8 }
    let ns = error as NSError
    let causes = ns.userInfo[NSMultipleUnderlyingErrorsKey] as? [NSError] ?? []
    if ([ns] + causes).contains(where: {
      $0.domain == "ModelManagerServices.ModelManagerError" && $0.code == 1008
    }) { return 9 }
    return 4
  }

  static func main() async {
    let bridge = DemoBridge()
    do {
      try await bridge.connect()
      let payment = Lookup(
        bridge: bridge, name: "payment_status",
        description: "Look up the status of one synthetic payment by its ID.",
        key: "id", range: 1...3
      )
      let orders = Lookup(
        bridge: bridge, name: "list_orders",
        description: "List the first N synthetic orders. Set limit to N.",
        key: "limit", range: 1...5
      )
      // CI exercises the same tool bindings without starting a language model.
      if CommandLine.arguments.dropFirst().elementsEqual(["--test-bridge"]) {
        async let status = payment.call(arguments: GeneratedContent(properties: ["id": 1]))
        async let rows = orders.call(arguments: GeneratedContent(properties: ["limit": 2]))
        _ = try await (status, rows)
        return
      }
      let model = SystemLanguageModel.default
      switch model.availability {
      case .available: break
      case .unavailable(.appleIntelligenceNotEnabled): exit(5)
      case .unavailable(.deviceNotEligible): exit(6)
      case .unavailable(.modelNotReady): exit(7)
      default: exit(2)
      }
      let session = LanguageModelSession(
        model: model,
        tools: [payment, orders],
        instructions: """
          Answer using the supplied tools. Perform each requested lookup exactly once.
          Use the returned records and keep your answer short.
          """
      )
      // The parent checks the actual broker responses instead of trusting generated prose.
      #if compiler(>=6.4)
        let options = GenerationOptions(samplingMode: .greedy, maximumResponseTokens: 384)
      #else
        let options = GenerationOptions(sampling: .greedy, maximumResponseTokens: 384)
      #endif
      _ = try await session.respond(
        to: "Check the status of payment 1 and list the first two orders.",
        options: options
      )
    } catch {
      exit(failureCode(error))
    }
  }
}
