import CoreTransferable
import Foundation
import SwiftUI
import UniformTypeIdentifiers

struct JPEGResultArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .jpeg) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

struct PNGResultArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .png) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

struct GenericResultArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .data) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

struct PlainTextResultArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .plainText) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

struct JPEGResultDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.jpeg] }
    let data: Data

    init(data: Data) {
        self.data = data
    }

    init(configuration: ReadConfiguration) throws {
        data = configuration.file.regularFileContents ?? Data()
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}
