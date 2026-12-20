// Generated from public/tools.json. Do not edit by hand.
import Foundation

public enum ToolID: String, CaseIterable, Sendable, Hashable, Codable {
    case convert
    case shrink
    case wm
    case social
    case imageedit
    case imageresize
    case upscale
    case background
    case imagecollage
    case imagecolors
    case img2pdf
    case merge
    case pdfsplit
    case pdfextract
    case pdfimages
    case pdftext
    case pdfcompare
    case form
    case scan
    case sign
    case pdfpages
    case pdfwatermark
    case pdfnumbers
    case pdfmetadata
    case pdfcompress
    case ocr
    case ki
    case exif
    case exifview
    case idcopy
    case redact
    case csv
    case tableconvert
    case diff
    case qr
    case password
    case passport
    case voice
    case cv
    case favicon
    case hash
    case unittime
    case screenrecord
    case devicecheck
    case contactfiles
    case zipfiles
    case invoice
    case pdfxlsx
    case pdfembeddedimages
    case tablemerge
    case pdfpassword
    case pdfdocx
    case videocompress
    case pdfa
    case videoconvert
    case videoaudio
    case videotrim
    case videogif
    case videomute
    case videosocial
    case audioprocess
}

public enum GeneratedToolCatalog {
    public static let all: [ToolCatalogEntry] = [
        ToolCatalogEntry(
            id: .convert,
            category: .images,
            name: LocalizedText(de: "Konvertieren", en: "Convert"),
            route: LocalizedText(de: "/heic-in-jpg/", en: "/en/heic-to-jpg/"),
            description: LocalizedText(de: "JPG, PNG, WebP und AVIF lokal umwandeln; HEIC nur in Safari 17+ oder kompatiblen WebKit-Browsern mit Apples lokalem Codec.", en: "Convert JPG, PNG, WebP and AVIF locally; HEIC only in Safari 17+ or compatible WebKit browsers with Apple’s local codec."),
            synonymsDE: ["iPhone Foto", "iPhone-Foto", "Bildformat", "AVIF", "PNG", "WebP"],
            synonymsEN: ["iPhone photo", "image format", "AVIF", "PNG", "WebP"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif"],
            parameters: [
                ToolParameterDefinition(
                    name: "to",
                    kind: .enumeration,
                    values: ["jpg", "png", "webp", "avif"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "conv-format"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "HEIC nur in Safari", en: "HEIC in Safari only"),
            note: LocalizedText(de: "JPG, PNG, WebP und AVIF werden lokal umgewandelt. HEIC/HEIF wird im Web nur versucht, wenn Safari 17+ oder ein kompatibler WebKit-Browser Apples lokalen Codec freigibt; Chrome und Firefox auf dem Mac können HEIC hier nicht lokal lesen.", en: "JPG, PNG, WebP and AVIF are converted locally. HEIC/HEIF is attempted on the web only when Safari 17+ or a compatible WebKit browser exposes Apple’s local codec; Chrome and Firefox on Mac cannot read HEIC locally here."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 20, maximumTotalBytes: 314572800)
        ),
        ToolCatalogEntry(
            id: .shrink,
            category: .images,
            name: LocalizedText(de: "Verkleinern", en: "Resize"),
            route: LocalizedText(de: "/bild-verkleinern/", en: "/en/resize-image/"),
            description: LocalizedText(de: "Auch große Kamerafotos lokal auf eine Zielgröße bringen — für Portale mit Upload-Limit. Format wird automatisch JPG.", en: "Bring even large camera photos below a target file size locally for portals with upload limits. The output is automatically converted to JPG."),
            synonymsDE: ["zu groß", "Amt", "Bewerbungsportal", "E-Mail-Anhang", "Bild komprimieren", "500 KB", "2 MB", "Zielgröße KB"],
            synonymsEN: ["compress image", "target KB", "500 KB", "2 MB", "too large", "application portal", "email attachment", "shrink JPG"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["image/jpeg"],
            parameters: [
                ToolParameterDefinition(
                    name: "target_kb",
                    kind: .number,
                    values: [],
                    minimum: 0.001,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "shrink-kb"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "auf Ziel-KB", en: "to a target size"),
            note: LocalizedText(de: "Bis 50 MB pro Datei. Wenn die lokale Plattform das Format unterstützt, werden große Kamerafotos bis 8192 px je Kante und 50 MP auf höchstens 4096 px / 16 MP Arbeitsauflösung reduziert und als JPG ausgegeben.", en: "Up to 50 MB per file. When the local platform supports the format, large camera photos up to 8192 px per edge and 50 MP are reduced to a maximum 4096 px / 16 MP working resolution and exported as JPG."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 1, maximumTotalBytes: 52428800)
        ),
        ToolCatalogEntry(
            id: .wm,
            category: .images,
            name: LocalizedText(de: "Wasserzeichen", en: "Watermark"),
            route: LocalizedText(de: "/wasserzeichen-bild/", en: "/en/watermark-image/"),
            description: LocalizedText(de: "Text-Wasserzeichen auf Bilder legen — einzeln in einer Ecke oder diagonal gekachelt über die ganze Fläche.", en: "Place a text watermark on images, either once in a corner or repeated diagonally across the entire image."),
            synonymsDE: ["Wasserzeichen", "Copyright", "Text auf Bild", "Bild schützen", "Logo Text", "Foto markieren", "Batch Wasserzeichen"],
            synonymsEN: ["watermark", "add watermark", "copyright text", "protect photo", "stamp image", "diagonal watermark", "batch watermark"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["image/jpeg"],
            parameters: [
                ToolParameterDefinition(
                    name: "position",
                    kind: .enumeration,
                    values: ["tile", "br", "c"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "wm-position"
                ),
                ToolParameterDefinition(
                    name: "opacity",
                    kind: .integer,
                    values: [],
                    minimum: 0,
                    maximum: 100,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "wm-opacity"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Text aufs Bild", en: "add text to images"),
            note: LocalizedText(de: "Text-Wasserzeichen auf Bilder legen — einzeln in einer Ecke oder diagonal gekachelt über die ganze Fläche.", en: "Place a text watermark on images, either once in a corner or repeated diagonally across the entire image."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 20, maximumTotalBytes: 314572800)
        ),
        ToolCatalogEntry(
            id: .social,
            category: .images,
            name: LocalizedText(de: "Social-Formate", en: "Social formats"),
            route: LocalizedText(de: "/social-media-formate/", en: "/en/social-media-image-sizes/"),
            description: LocalizedText(de: "Format wählen und direkt exportieren oder den mittigen Standardausschnitt im Bild anpassen. Das JPG hat die exakte Zielauflösung.", en: "Choose a format and export immediately or adjust the centred default crop. The JPG uses the exact target resolution."),
            synonymsDE: ["Instagram", "TikTok", "Story", "Reel", "YouTube Thumbnail", "LinkedIn Banner", "X Header"],
            synonymsEN: ["Instagram", "TikTok", "Story", "Reel", "YouTube thumbnail", "LinkedIn banner", "X header"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["image/jpeg"],
            parameters: [
                ToolParameterDefinition(
                    name: "preset",
                    kind: .enumeration,
                    values: ["instagram_post", "instagram_portrait", "instagram_story", "tiktok", "youtube_thumbnail", "linkedin_banner", "x_header"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "social-format"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Zuschnitt für Posts", en: "crop for posts"),
            note: LocalizedText(de: "Format wählen und direkt exportieren oder den mittigen Standardausschnitt im Bild anpassen. Das JPG hat die exakte Zielauflösung.", en: "Choose a format and export immediately or adjust the centred default crop. The JPG uses the exact target resolution."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 1, maximumTotalBytes: 52428800)
        ),
        ToolCatalogEntry(
            id: .imageedit,
            category: .images,
            name: LocalizedText(de: "Zuschneiden & Drehen", en: "Crop & rotate"),
            route: LocalizedText(de: "/bild-zuschneiden-drehen/", en: "/en/crop-rotate-image/"),
            description: LocalizedText(de: "Das ganze Bild ist direkt exportierbar. Optional den Ausschnitt an den Griffen anpassen oder verschieben; Drehen und Spiegeln sind ebenfalls möglich.", en: "The full image is ready to export. Optionally adjust or move the crop; rotation and flipping are also available."),
            synonymsDE: ["Bild drehen", "Foto zuschneiden", "Bild spiegeln", "Crop"],
            synonymsEN: ["rotate image", "crop photo", "flip image"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["image/jpeg", "image/png", "image/webp"],
            parameters: [
                ToolParameterDefinition(
                    name: "crop",
                    kind: .enumeration,
                    values: ["free", "original", "1:1", "4:3", "3:2", "16:9"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "imageedit-crop"
                ),
                ToolParameterDefinition(
                    name: "orientation",
                    kind: .enumeration,
                    values: ["landscape", "portrait"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "imageedit-orientation"
                ),
                ToolParameterDefinition(
                    name: "format",
                    kind: .enumeration,
                    values: ["jpg", "png", "webp"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "imageedit-format"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "spiegeln inklusive", en: "flip included"),
            note: LocalizedText(de: "Das ganze Bild ist direkt exportierbar. Optional den Ausschnitt an den Griffen anpassen oder verschieben; Drehen und Spiegeln sind ebenfalls möglich.", en: "The full image is ready to export. Optionally adjust or move the crop; rotation and flipping are also available."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 1, maximumTotalBytes: 52428800)
        ),
        ToolCatalogEntry(
            id: .imageresize,
            category: .images,
            name: LocalizedText(de: "Bildgröße ändern", en: "Resize dimensions"),
            route: LocalizedText(de: "/bildgroesse-aendern/", en: "/en/resize-image-dimensions/"),
            description: LocalizedText(de: "Breite und Höhe in Pixel oder Prozent ändern. Das Seitenverhältnis bleibt auf Wunsch erhalten.", en: "Change width and height in pixels or percent while keeping the aspect ratio locked when needed."),
            synonymsDE: ["Bild skalieren", "Abmessungen ändern", "1920 px", "1080 px", "50 Prozent"],
            synonymsEN: ["scale image", "change dimensions", "1920 px", "1080 px", "50 percent"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["image/jpeg", "image/png", "image/webp"],
            parameters: [
                ToolParameterDefinition(
                    name: "mode",
                    kind: .enumeration,
                    values: ["pixels", "percent"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "imageresize-mode"
                ),
                ToolParameterDefinition(
                    name: "width",
                    kind: .number,
                    values: [],
                    minimum: 1,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "imageresize-width"
                ),
                ToolParameterDefinition(
                    name: "height",
                    kind: .number,
                    values: [],
                    minimum: 1,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "imageresize-height"
                ),
                ToolParameterDefinition(
                    name: "lock_aspect_ratio",
                    kind: .boolean,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "imageresize-lock"
                ),
                ToolParameterDefinition(
                    name: "format",
                    kind: .enumeration,
                    values: ["jpg", "png", "webp"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "imageresize-format"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Pixel oder Prozent", en: "pixels or percent"),
            note: LocalizedText(de: "Breite und Höhe in Pixel oder Prozent ändern. Das Seitenverhältnis bleibt auf Wunsch erhalten.", en: "Change width and height in pixels or percent while keeping the aspect ratio locked when needed."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 1, maximumTotalBytes: 52428800)
        ),
        ToolCatalogEntry(
            id: .upscale,
            category: .images,
            name: LocalizedText(de: "Hochskalieren", en: "Upscale"),
            route: LocalizedText(de: "/bild-hochskalieren/", en: "/en/upscale-image/"),
            description: LocalizedText(de: "Ein Bild nach deinem ausdrücklichen Start lokal mit AMD SESR auf die doppelte Größe hochskalieren und als JPG oder PNG speichern.", en: "After your explicit start, upscale one image locally to twice its size with AMD SESR and save it as JPG or PNG."),
            synonymsDE: ["Bild vergrößern", "Auflösung erhöhen", "KI Upscale", "2x hochskalieren", "Foto schärfen", "Super Resolution", "AMD SESR"],
            synonymsEN: ["upscale image", "AI upscaler", "2x resolution", "enlarge photo", "enhance resolution", "super resolution", "AMD SESR"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["image/jpeg", "image/png"],
            parameters: [
                ToolParameterDefinition(
                    name: "format",
                    kind: .enumeration,
                    values: ["jpg", "png"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "upscale-format"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "2× · lokal · CPU", en: "2× · local · CPU"),
            note: LocalizedText(de: "Das Apache-2.0-Modell und die Single-Thread-CPU-Runtime laden erst nach deinem Start vom Website-Origin. Bild und Verarbeitung bleiben auf deinem Gerät.", en: "The Apache-2.0 model and single-thread CPU runtime load from this website only after you start. Your image and processing stay on your device."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 1, maximumTotalBytes: 52428800)
        ),
        ToolCatalogEntry(
            id: .background,
            category: .images,
            name: LocalizedText(de: "Hintergrund weg (Personen)", en: "Remove background (People)"),
            route: LocalizedText(de: "/hintergrund-entfernen/", en: "/en/remove-background/"),
            description: LocalizedText(de: "Personen lokal im Browser freistellen und als transparentes PNG speichern (332 KB Apache-2.0-Modell, kein Upload). Für beliebige Objekte nutzt die native iOS-App Apples Vision-Framework.", en: "Cut out people locally in your browser and export a transparent PNG (332 KB Apache-2.0 model, zero upload). Native iOS Apple Vision also handles arbitrary objects."),
            synonymsDE: [],
            synonymsEN: [],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["image/png"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: nil,
            note: LocalizedText(de: "Personen (100 % lokal): Läuft mit dem geprüften 332-KB-Apache-2.0-Modell direkt im Browser als transparentes PNG. Die native iOS-App nutzt zusätzlich Apples Vision-Framework für beliebige Motive.", en: "People (100% local): Runs the reviewed 332 KB Apache-2.0 model directly in your browser to export a transparent PNG. Native iOS Apple Vision handles arbitrary subjects too."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 1, maximumTotalBytes: 52428800)
        ),
        ToolCatalogEntry(
            id: .imagecollage,
            category: .images,
            name: LocalizedText(de: "Bilder zusammenfügen", en: "Combine images"),
            route: LocalizedText(de: "/bilder-zusammenfuegen/", en: "/en/combine-images/"),
            description: LocalizedText(de: "Mehrere Bilder in Auswahlreihenfolge nebeneinander, untereinander oder als Raster ausgeben.", en: "Place several images in their selected order side by side, vertically or in a contact sheet."),
            synonymsDE: ["Collage", "Kontaktbogen", "Bilder nebeneinander", "Bilder untereinander"],
            synonymsEN: ["collage", "contact sheet", "images side by side", "images vertically"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["image/jpeg", "image/png"],
            parameters: [
                ToolParameterDefinition(
                    name: "layout",
                    kind: .enumeration,
                    values: ["side-by-side", "stacked", "contact-sheet"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "imagecollage-layout"
                ),
                ToolParameterDefinition(
                    name: "format",
                    kind: .enumeration,
                    values: ["jpg", "png"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "imagecollage-format"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Reihe oder Raster", en: "row or contact sheet"),
            note: LocalizedText(de: "Mehrere Bilder in Auswahlreihenfolge nebeneinander, untereinander oder als Raster ausgeben.", en: "Place several images in their selected order side by side, vertically or in a contact sheet."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 20, maximumTotalBytes: 314572800)
        ),
        ToolCatalogEntry(
            id: .imagecolors,
            category: .images,
            name: LocalizedText(de: "Farbe aus Bild", en: "Colour from image"),
            route: LocalizedText(de: "/farbe-aus-bild/", en: "/en/pick-color-from-image/"),
            description: LocalizedText(de: "Bildfarbe auswählen, Farbwerte ablesen und passende analoge, komplementäre oder weitere HSL-Schemata anzeigen.", en: "Pick an image colour, read its values and view analogous, complementary or other HSL schemes."),
            synonymsDE: ["Farbpicker", "Farbe bestimmen", "HEX aus Foto", "Palette", "Goethe Farbkreis", "Komplementärfarben", "Triade", "WCAG Kontrast"],
            synonymsEN: ["color picker", "colour picker", "identify color", "HEX from photo", "palette", "RGB HSL", "WCAG contrast", "complementary colors"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: [],
            parameters: [
                ToolParameterDefinition(
                    name: "scheme",
                    kind: .enumeration,
                    values: ["complementary", "analogous", "triad", "split-complementary", "tetradic", "square", "monochromatic"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "imagecolors-scheme"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "HEX, Palette & Farbschema", en: "HEX, palette & schemes"),
            note: LocalizedText(de: "Bildfarbe auswählen, Farbwerte ablesen und passende analoge, komplementäre oder weitere HSL-Schemata anzeigen.", en: "Pick an image colour, read its values and view analogous, complementary or other HSL schemes."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 1, maximumTotalBytes: 52428800)
        ),
        ToolCatalogEntry(
            id: .img2pdf,
            category: .pdf,
            name: LocalizedText(de: "Bilder → PDF", en: "Images → PDF"),
            route: LocalizedText(de: "/bilder-in-pdf/", en: "/en/images-to-pdf/"),
            description: LocalizedText(de: "Mehrere Bilder werden in der gewählten Reihenfolge zu einem PDF (A4, eine Seite pro Bild).", en: "Combine several images into one A4 PDF in the selected order, with one image per page."),
            synonymsDE: ["Fotos in PDF", "JPG in PDF", "PNG in PDF", "Bilder als PDF", "mehrere Bilder PDF", "A4 PDF erstellen"],
            synonymsEN: ["JPG to PDF", "PNG to PDF", "photos to PDF", "combine images to PDF", "image to A4 PDF", "picture to PDF"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["application/pdf"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Fotos als A4-PDF", en: "photos as A4 PDF"),
            note: LocalizedText(de: "Mehrere Bilder werden in der gewählten Reihenfolge zu einem PDF (A4, eine Seite pro Bild).", en: "Combine several images into one A4 PDF in the selected order, with one image per page."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 20, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .merge,
            category: .pdf,
            name: LocalizedText(de: "PDF zusammenfügen", en: "Merge PDFs"),
            route: LocalizedText(de: "/pdf-zusammenfuegen/", en: "/en/merge-pdf/"),
            description: LocalizedText(de: "Mehrere PDFs werden in der gewählten Reihenfolge zu einer Datei verbunden.", en: "Combine several PDF files into one document in the order you selected them."),
            synonymsDE: ["PDF verbinden", "PDF kombinieren", "PDFs zusammenlegen", "zwei PDFs zu einer", "PDF vereinen", "Dokumente verbinden"],
            synonymsEN: ["combine PDF", "join PDF", "merge PDF files", "combine two PDFs", "append PDF", "stitch PDFs"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["application/pdf"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "mehrere → eine", en: "several → one"),
            note: LocalizedText(de: "Mehrere PDFs werden in der gewählten Reihenfolge zu einer Datei verbunden.", en: "Combine several PDF files into one document in the order you selected them."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 20, maximumTotalBytes: 524288000)
        ),
        ToolCatalogEntry(
            id: .pdfsplit,
            category: .pdf,
            name: LocalizedText(de: "PDF teilen", en: "Split PDF"),
            route: LocalizedText(de: "/pdf-teilen/", en: "/en/split-pdf/"),
            description: LocalizedText(de: "Jede Seite einzeln speichern oder Bereiche wie 1–3 und 5 als getrennte PDFs ausgeben.", en: "Save every page separately or turn ranges such as 1–3 and 5 into separate PDF files."),
            synonymsDE: ["PDF aufteilen", "splitten", "einzelne Seiten"],
            synonymsEN: ["separate PDF", "individual pages", "page ranges"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["application/pdf"],
            parameters: [
                ToolParameterDefinition(
                    name: "mode",
                    kind: .enumeration,
                    values: ["each", "ranges"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "pdfsplit-each"
                ),
                ToolParameterDefinition(
                    name: "ranges",
                    kind: .string,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: 256,
                    pattern: "^\\s*\\d+(?:\\s*-\\s*\\d+)?(?:\\s*,\\s*\\d+(?:\\s*-\\s*\\d+)?)*\\s*$",
                    controlID: "pdfsplit-range"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Seiten einzeln oder Bereiche", en: "single pages or ranges"),
            note: LocalizedText(de: "Jede Seite einzeln speichern oder Bereiche wie 1–3 und 5 als getrennte PDFs ausgeben.", en: "Save every page separately or turn ranges such as 1–3 and 5 into separate PDF files."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .pdfextract,
            category: .pdf,
            name: LocalizedText(de: "Seiten extrahieren", en: "Extract pages"),
            route: LocalizedText(de: "/pdf-seiten-extrahieren/", en: "/en/extract-pdf-pages/"),
            description: LocalizedText(de: "Seiten wie 1–3 und 5 auswählen und gemeinsam als eine neue PDF speichern.", en: "Select pages such as 1–3 and 5, then save them together as one new PDF."),
            synonymsDE: ["PDF Seiten speichern", "einzelne Seiten", "Seiten auswählen"],
            synonymsEN: ["save PDF pages", "individual pages", "select pages"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["application/pdf"],
            parameters: [
                ToolParameterDefinition(
                    name: "pages",
                    kind: .string,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: 256,
                    pattern: "^\\s*\\d+(?:\\s*-\\s*\\d+)?(?:\\s*,\\s*\\d+(?:\\s*-\\s*\\d+)?)*\\s*$",
                    controlID: "pdfextract-pages"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Auswahl → eine PDF", en: "selection → one PDF"),
            note: LocalizedText(de: "Seiten wie 1–3 und 5 auswählen und gemeinsam als eine neue PDF speichern.", en: "Select pages such as 1–3 and 5, then save them together as one new PDF."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .pdfimages,
            category: .pdf,
            name: LocalizedText(de: "PDF → JPG/PNG", en: "PDF → JPG/PNG"),
            route: LocalizedText(de: "/pdf-in-jpg/", en: "/en/pdf-to-jpg/"),
            description: LocalizedText(de: "Jede PDF-Seite als einzelnes JPG oder PNG rendern und separat herunterladen.", en: "Render every PDF page as an individual JPG or PNG image and download it separately."),
            synonymsDE: ["PDF in Bild", "PDF zu JPG", "PDF zu PNG", "Seiten rendern"],
            synonymsEN: ["PDF to image", "PDF to JPG", "PDF to PNG", "render pages"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["image/jpeg", "image/png"],
            parameters: [
                ToolParameterDefinition(
                    name: "format",
                    kind: .enumeration,
                    values: ["jpg", "png"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "pdfimages-format"
                ),
                ToolParameterDefinition(
                    name: "dpi",
                    kind: .enumeration,
                    values: ["96", "150", "300"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "pdfimages-dpi"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Seiten als Bilder", en: "pages as images"),
            note: LocalizedText(de: "Jede PDF-Seite als einzelnes JPG oder PNG rendern und separat herunterladen.", en: "Render every PDF page as an individual JPG or PNG image and download it separately."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .pdftext,
            category: .pdf,
            name: LocalizedText(de: "Text aus PDF", en: "Text from PDF"),
            route: LocalizedText(de: "/text-aus-pdf/", en: "/en/extract-text-from-pdf/"),
            description: LocalizedText(de: "Durchsuchbaren Text seitenweise aus einer PDF lesen, kopieren oder als TXT speichern.", en: "Read searchable text from a PDF page by page, copy it or save it as a TXT file."),
            synonymsDE: ["PDF Text extrahieren", "PDF auslesen", "PDF in TXT"],
            synonymsEN: ["extract PDF text", "read PDF", "PDF to TXT"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["text/plain"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "kopieren oder TXT", en: "copy or TXT"),
            note: LocalizedText(de: "Durchsuchbaren Text seitenweise aus einer PDF lesen, kopieren oder als TXT speichern.", en: "Read searchable text from a PDF page by page, copy it or save it as a TXT file."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .pdfcompare,
            category: .pdf,
            name: LocalizedText(de: "PDF vergleichen", en: "Compare PDFs"),
            route: LocalizedText(de: "/pdf-vergleichen/", en: "/en/compare-pdf/"),
            description: LocalizedText(de: "Den auslesbaren Text zweier PDFs vergleichen. Layout, Formatierung und Bilder bleiben bewusst außen vor.", en: "Compare the readable text in two PDFs. Layout, formatting and images are deliberately excluded."),
            synonymsDE: ["PDF Diff", "zwei PDFs vergleichen", "Änderungen finden"],
            synonymsEN: ["PDF diff", "compare two PDFs", "find changes"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: [],
            parameters: [
                ToolParameterDefinition(
                    name: "view",
                    kind: .enumeration,
                    values: ["inline", "split"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "diff-inline-button"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Textunterschiede", en: "text differences"),
            note: LocalizedText(de: "Den auslesbaren Text zweier PDFs vergleichen. Layout, Formatierung und Bilder bleiben bewusst außen vor.", en: "Compare the readable text in two PDFs. Layout, formatting and images are deliberately excluded."),
            inputLimits: ToolInputLimits(maximumInputBytes: 104857600, maximumFiles: 2, maximumTotalBytes: 209715200)
        ),
        ToolCatalogEntry(
            id: .form,
            category: .pdf,
            name: LocalizedText(de: "Formular ausfüllen", en: "Fill PDF form"),
            route: LocalizedText(de: "/pdf-ausfuellen/", en: "/en/fill-pdf/"),
            description: LocalizedText(de: "PDF mit Formularfeldern öffnen, direkt hier ausfüllen, fertiges PDF speichern. Kein Adobe, kein Konto.", en: "Open a PDF with form fields, complete it here and save the finished document. No Adobe and no account."),
            synonymsDE: ["PDF ausfüllen", "Formular ausfüllen", "PDF bearbeiten", "Antrag ausfüllen", "Formularfelder", "PDF fixieren"],
            synonymsEN: ["fill PDF form", "complete PDF", "editable PDF", "flatten PDF form", "type on PDF", "PDF fields"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["application/pdf"],
            parameters: [
                ToolParameterDefinition(
                    name: "flatten",
                    kind: .boolean,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "form-flatten"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "PDF ohne Adobe", en: "without Adobe"),
            note: LocalizedText(de: "PDF mit Formularfeldern öffnen, direkt hier ausfüllen, fertiges PDF speichern. Kein Adobe, kein Konto.", en: "Open a PDF with form fields, complete it here and save the finished document. No Adobe and no account."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .scan,
            category: .pdf,
            name: LocalizedText(de: "Scannen", en: "Scan"),
            route: LocalizedText(de: "/dokument-scannen/", en: "/en/scan-document/"),
            description: LocalizedText(de: "Dokument fotografieren, als S/W, Graustufen oder Original filtern und mehrere Seiten als PDF speichern.", en: "Photograph a document, filter it as black and white, greyscale or original, and save multiple pages as a PDF."),
            synonymsDE: ["Dokument scannen", "Beleg scannen", "Foto als Scan", "Scan PDF", "Schwarzweiß PDF", "Quittung PDF"],
            synonymsEN: ["scan to PDF", "document scanner", "receipt scanner", "photo to scan", "black and white PDF", "mobile scan"],
            acceptedTypes: ["image/*"],
            producedTypes: ["application/pdf"],
            parameters: [
                ToolParameterDefinition(
                    name: "mode",
                    kind: .enumeration,
                    values: ["doc", "gray", "none"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "scan-mode"
                ),
                ToolParameterDefinition(
                    name: "intensity",
                    kind: .integer,
                    values: [],
                    minimum: 1,
                    maximum: 30,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "scan-intensity"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Foto → S/W-PDF", en: "photo → B/W PDF"),
            note: LocalizedText(de: "Dokument fotografieren, als S/W, Graustufen oder Original filtern und bis zu 20 Seiten als PDF speichern. Gesammelte Seitenbilder höchstens 128 MiB, Ausgabe höchstens 150 MiB.", en: "Photograph a document, filter it as black and white, greyscale or original, and save up to 20 pages as a PDF. Collected page images are capped at 128 MiB and output at 150 MiB."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .sign,
            category: .pdf,
            name: LocalizedText(de: "Signieren", en: "Sign"),
            route: LocalizedText(de: "/pdf-signieren/", en: "/en/sign-pdf/"),
            description: LocalizedText(de: "Web: Unterschrift zeichnen oder als PNG, JPG oder WebP laden, weißen Hintergrund freistellen, separat als PNG speichern und mit Datum/Ort frei in einer PDF platzieren. iOS: zeichnen oder importieren, vorhandenen Hintergrund/Transparenz beibehalten und als fertige PDF teilen. Einfache elektronische Signatur — keine qualifizierte Signatur.", en: "Web: draw or import a PNG, JPG or WebP signature, isolate a white background, save it separately as PNG, and freely place it in a PDF with date/location. iOS: draw or import, preserve the existing background/transparency, and share the finished PDF. This is a simple electronic signature, not a qualified one."),
            synonymsDE: ["PDF unterschreiben", "Unterschrift einfügen", "elektronische Signatur", "Dokument signieren", "Vertrag unterschreiben", "Handunterschrift PDF"],
            synonymsEN: ["sign PDF", "add signature to PDF", "e-signature", "draw signature", "sign document", "sign contract locally"],
            acceptedTypes: ["application/pdf", ".pdf", "image/png", "image/jpeg", "image/webp", ".png", ".jpg", ".jpeg", ".webp"],
            producedTypes: ["application/pdf", "image/png"],
            parameters: [
                ToolParameterDefinition(
                    name: "source",
                    kind: .enumeration,
                    values: ["draw", "file"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "sign-source-draw"
                ),
                ToolParameterDefinition(
                    name: "page",
                    kind: .integer,
                    values: [],
                    minimum: 1,
                    maximum: 1000,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "sign-page"
                ),
                ToolParameterDefinition(
                    name: "position",
                    kind: .enumeration,
                    values: ["br", "bl", "bc"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "sign-position"
                ),
                ToolParameterDefinition(
                    name: "size_percent",
                    kind: .number,
                    values: [],
                    minimum: 0.1,
                    maximum: 100,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "sign-size"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "zeichnen · Datum · Ort", en: "draw · date · location"),
            note: LocalizedText(de: "Web und iOS: zeichnen oder Bild laden, Unterschrift, optionales Datum und Ort frei platzieren; alles lokal. Nur Web stellt weißen Hintergrund frei und bietet die vorbereitete PNG separat an. iOS behält den Bildhintergrund beziehungsweise vorhandene Transparenz und teilt nur die fertige PDF. Einfache elektronische Signatur — keine qualifizierte Signatur.", en: "Web and iOS: draw or load an image, then freely place the signature, optional date and location; everything stays local. Only the web isolates a white background and offers the prepared PNG separately. iOS preserves the image background or existing transparency and shares only the finished PDF. This is a simple electronic signature, not a qualified one."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .pdfpages,
            category: .pdf,
            name: LocalizedText(de: "PDF-Seiten", en: "PDF pages"),
            route: LocalizedText(de: "/pdf-seiten/", en: "/en/organize-pdf-pages/"),
            description: LocalizedText(de: "PDF-Seiten als Vorschau ordnen, drehen oder löschen. Touch-Drag funktioniert auch auf dem Telefon.", en: "Reorder PDF pages as thumbnails, rotate them or delete them. Touch dragging also works on phones."),
            synonymsDE: ["PDF Seiten sortieren", "PDF Seite löschen", "PDF drehen", "Seitenreihenfolge ändern", "PDF organisieren", "Seiten entfernen"],
            synonymsEN: ["organize PDF", "reorder PDF pages", "delete PDF page", "rotate PDF", "rearrange PDF", "remove PDF pages"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["application/pdf"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "löschen · drehen", en: "delete · rotate"),
            note: LocalizedText(de: "PDF-Seiten als Vorschau ordnen, drehen oder löschen. Touch-Drag funktioniert auch auf dem Telefon.", en: "Reorder PDF pages as thumbnails, rotate them or delete them. Touch dragging also works on phones."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .pdfwatermark,
            category: .pdf,
            name: LocalizedText(de: "PDF-Wasserzeichen", en: "PDF watermark"),
            route: LocalizedText(de: "/wasserzeichen-pdf/", en: "/en/watermark-pdf/"),
            description: LocalizedText(de: "Einen Text diagonal mittig oder unten rechts auf jede PDF-Seite setzen.", en: "Place text diagonally in the centre or at the bottom right of every PDF page."),
            synonymsDE: ["PDF markieren", "Vertraulich", "Entwurf", "Copyright"],
            synonymsEN: ["mark PDF", "confidential", "draft", "copyright"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["application/pdf"],
            parameters: [
                ToolParameterDefinition(
                    name: "position",
                    kind: .enumeration,
                    values: ["diagonal", "bottom-right"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "pdfwatermark-position"
                ),
                ToolParameterDefinition(
                    name: "opacity",
                    kind: .integer,
                    values: [],
                    minimum: 0,
                    maximum: 100,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "pdfwatermark-opacity"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Text auf jede Seite", en: "text on every page"),
            note: LocalizedText(de: "Einen Text diagonal mittig oder unten rechts auf jede PDF-Seite setzen.", en: "Place text diagonally in the centre or at the bottom right of every PDF page."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .pdfnumbers,
            category: .pdf,
            name: LocalizedText(de: "PDF-Seitenzahlen", en: "PDF page numbers"),
            route: LocalizedText(de: "/seitenzahlen-pdf/", en: "/en/add-pdf-page-numbers/"),
            description: LocalizedText(de: "Schlichte Seitenzahlen unten mittig oder rechts auf jede PDF-Seite setzen.", en: "Add simple page numbers at the bottom centre or bottom right of every PDF page."),
            synonymsDE: ["PDF nummerieren", "Seite 1 von", "Seitennummern"],
            synonymsEN: ["number PDF", "page 1 of", "page numbering"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["application/pdf"],
            parameters: [
                ToolParameterDefinition(
                    name: "position",
                    kind: .enumeration,
                    values: ["bottom-center", "bottom-right"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "pdfnumbers-position"
                ),
                ToolParameterDefinition(
                    name: "start",
                    kind: .integer,
                    values: [],
                    minimum: 1,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "pdfnumbers-start"
                ),
                ToolParameterDefinition(
                    name: "format",
                    kind: .enumeration,
                    values: ["plain", "page-of-total"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "pdfnumbers-format"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "unten einfügen", en: "add at the bottom"),
            note: LocalizedText(de: "Schlichte Seitenzahlen unten mittig oder rechts auf jede PDF-Seite setzen.", en: "Add simple page numbers at the bottom centre or bottom right of every PDF page."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .pdfmetadata,
            category: .pdf,
            name: LocalizedText(de: "PDF-Metadaten", en: "PDF metadata"),
            route: LocalizedText(de: "/pdf-metadaten/", en: "/en/edit-pdf-metadata/"),
            description: LocalizedText(de: "Titel, Autor, Betreff und Schlagwörter ändern oder die Dokumentmetadaten entfernen.", en: "Edit title, author, subject and keywords or remove the document metadata."),
            synonymsDE: ["PDF Autor ändern", "PDF Titel", "Metadaten löschen", "Dokumentinfo"],
            synonymsEN: ["change PDF author", "PDF title", "remove metadata", "document info"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["application/pdf"],
            parameters: [
                ToolParameterDefinition(
                    name: "remove_all",
                    kind: .boolean,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "pdfmetadata-remove"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "ändern oder entfernen", en: "edit or remove"),
            note: LocalizedText(de: "Titel, Autor, Betreff und Schlagwörter ändern oder die Dokumentmetadaten entfernen.", en: "Edit title, author, subject and keywords or remove the document metadata."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .pdfcompress,
            category: .pdf,
            name: LocalizedText(de: "PDF komprimieren", en: "Compress PDF"),
            route: LocalizedText(de: "/pdf-komprimieren/", en: "/en/compress-pdf/"),
            description: LocalizedText(de: "Komprimiert direkt eingebettete Bilder und behält standardmäßig Text, Links, Vektoren und Formulare. Für reine Scans ist ein stärkerer Rastermodus wählbar.", en: "Re-encode directly embedded images while retaining text, links, vectors and forms by default. A stronger raster mode is available for scans."),
            synonymsDE: ["PDF zu groß", "5 MB", "2 MB", "Dateigröße"],
            synonymsEN: ["PDF too large", "5 MB", "2 MB", "file size"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["application/pdf"],
            parameters: [
                ToolParameterDefinition(
                    name: "target_kb",
                    kind: .enumeration,
                    values: ["5120", "2048"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "compress-target"
                ),
                ToolParameterDefinition(
                    name: "mode",
                    kind: .enumeration,
                    values: ["preserve", "raster"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "compress-mode"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: nil,
            note: LocalizedText(de: "Komprimiert direkt eingebettete Bilder und behält standardmäßig Text, Links, Vektoren und Formulare. Für reine Scans ist ein stärkerer Rastermodus wählbar.", en: "Re-encode directly embedded images while retaining text, links, vectors and forms by default. A stronger raster mode is available for scans."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .ocr,
            category: .pdf,
            name: LocalizedText(de: "Texterkennung", en: "Text recognition"),
            route: LocalizedText(de: "/texterkennung/", en: "/en/text-recognition/"),
            description: LocalizedText(de: "Erkennt deutschen und englischen Text lokal in einem Bild oder PDF. Der CSP-geprüfte Single-Thread-Tesseract-Kern verarbeitet PDF-Seiten nacheinander; Eingabe bis 150 MB und 100 Seiten, Ausgabe bis 2.000.000 Zeichen. Text bleibt bearbeitbar und als TXT speicherbar. Kein Upload.", en: "Recognises German and English text locally in one image or PDF. The CSP-reviewed single-thread Tesseract core processes PDF pages sequentially; input is limited to 150 MB and 100 pages, output to 2,000,000 characters. Text stays editable and can be saved as TXT. No upload."),
            synonymsDE: ["OCR", "Texterkennung", "Bild zu Text", "PDF durchsuchbar", "Scan Text auslesen", "Tesseract", "Text aus Foto"],
            synonymsEN: ["OCR", "image to text", "PDF to text", "scan to text", "extract text from photo", "Tesseract", "recognize text"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif", "application/pdf", ".pdf"],
            producedTypes: ["text/plain"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Bild · PDF · DE + EN", en: "image · PDF · DE + EN"),
            note: LocalizedText(de: "Erkennt deutschen und englischen Text lokal in einem Bild oder PDF. Der CSP-geprüfte Single-Thread-Tesseract-Kern verarbeitet PDF-Seiten nacheinander; Eingabe bis 150 MB und 100 Seiten, Ausgabe bis 2.000.000 Zeichen. Text bleibt bearbeitbar und als TXT speicherbar. Kein Upload.", en: "Recognises German and English text locally in one image or PDF. The CSP-reviewed single-thread Tesseract core processes PDF pages sequentially; input is limited to 150 MB and 100 pages, output to 2,000,000 characters. Text stays editable and can be saved as TXT. No upload."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .ki,
            category: .images,
            name: LocalizedText(de: "KI-Kennzeichnung", en: "AI label"),
            route: LocalizedText(de: "/ki-kennzeichnung/", en: "/en/label-ai-images/"),
            description: LocalizedText(de: "Drei Angaben führen zu einer konservativen Selbsteinschätzung. Das Werkzeug könnte Metadaten, einen Umfeld-Text und optional ein sichtbares Label vorschlagen; jede sichtbare Einstellung bleibt übersteuerbar. Es analysiert nie den Bildinhalt. Stand: 8. August 2026, Art. 50 KI-VO in der durch Verordnung (EU) 2026/1744 (Digital Omnibus) geänderten Fassung und Leitlinien der Europäischen Kommission vom 20. Juli 2026. Keine Rechtsberatung; ersetzt keine anwaltliche Prüfung. Verantwortung und Freigabe bleiben beim Anwender; die Rechtslage kann sich ändern.", en: "Three answers produce a conservative self-assessment. The tool could suggest metadata, contextual wording and an optional visible label; every visible setting remains overridable. It never analyses image content. As of 8 August 2026: Article 50 of the EU AI Act as amended by Regulation (EU) 2026/1744 (Digital Omnibus), and European Commission Guidelines of 20 July 2026. Not legal advice or a substitute for review by qualified counsel. Users remain responsible; the law may change."),
            synonymsDE: ["KI Kennzeichnung", "EU KI-VO", "Art 50 AI Act", "KI Bild markieren", "AI Label", "IPTC XMP KI", "Transparenzpflicht"],
            synonymsEN: ["EU AI Act", "Article 50", "AI disclosure", "label AI image", "IPTC XMP AI", "AI generated watermark", "AI compliance"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["image/jpeg", "application/pdf"],
            parameters: [
                ToolParameterDefinition(
                    name: "real",
                    kind: .enumeration,
                    values: ["ja", "kuenstlich", "unklar"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: nil
                ),
                ToolParameterDefinition(
                    name: "edit",
                    kind: .enumeration,
                    values: ["ja", "nein"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: nil
                ),
                ToolParameterDefinition(
                    name: "kontext",
                    kind: .enumeration,
                    values: ["werbung", "kunst", "privat"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: nil
                ),
                ToolParameterDefinition(
                    name: "image_type",
                    kind: .enumeration,
                    values: ["gen", "edit"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "ki-mode"
                ),
                ToolParameterDefinition(
                    name: "visible_label",
                    kind: .boolean,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "ki-visible"
                ),
                ToolParameterDefinition(
                    name: "position",
                    kind: .enumeration,
                    values: ["br", "bl", "tr", "tl"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "ki-position"
                ),
                ToolParameterDefinition(
                    name: "style",
                    kind: .enumeration,
                    values: ["white", "black"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "ki-style"
                ),
                ToolParameterDefinition(
                    name: "size",
                    kind: .enumeration,
                    values: ["xs", "min", "std"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "ki-size"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Selbsteinschätzung · Protokoll", en: "self-assessment · record"),
            note: LocalizedText(de: "Drei Angaben führen zu einer konservativen Selbsteinschätzung. Das Werkzeug könnte Metadaten, einen Umfeld-Text und optional ein sichtbares Label vorschlagen; jede sichtbare Einstellung bleibt übersteuerbar. Es analysiert nie den Bildinhalt. Stand: 8. August 2026, Art. 50 KI-VO in der durch Verordnung (EU) 2026/1744 (Digital Omnibus) geänderten Fassung und Leitlinien der Europäischen Kommission vom 20. Juli 2026. Keine Rechtsberatung; ersetzt keine anwaltliche Prüfung. Verantwortung und Freigabe bleiben beim Anwender; die Rechtslage kann sich ändern.", en: "Three answers produce a conservative self-assessment. The tool could suggest metadata, contextual wording and an optional visible label; every visible setting remains overridable. It never analyses image content. As of 8 August 2026: Article 50 of the EU AI Act as amended by Regulation (EU) 2026/1744 (Digital Omnibus), and European Commission Guidelines of 20 July 2026. Not legal advice or a substitute for review by qualified counsel. Users remain responsible; the law may change."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 1, maximumTotalBytes: 52428800)
        ),
        ToolCatalogEntry(
            id: .exif,
            category: .images,
            name: LocalizedText(de: "EXIF entfernen", en: "Remove EXIF"),
            route: LocalizedText(de: "/exif-entfernen/", en: "/en/remove-exif/"),
            description: LocalizedText(de: "Entfernt Metadaten wie Aufnahmeort, Zeitstempel und Kameradaten aus Fotos, bevor du sie teilst.", en: "Remove location, time, camera and other metadata before sharing. Results are re-encoded as new image files."),
            synonymsDE: ["GPS entfernen", "Metadaten löschen", "EXIF löschen", "Kamera Daten entfernen", "Foto anonymisieren", "Standort aus Bild löschen"],
            synonymsEN: ["strip EXIF", "remove GPS from photo", "delete metadata", "photo privacy", "clean image metadata", "remove camera info"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["image/jpeg"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Ort & Zeit löschen", en: "delete place & time"),
            note: LocalizedText(de: "Entfernt Metadaten wie Aufnahmeort, Zeitstempel und Kameradaten aus Fotos, bevor du sie teilst.", en: "Remove location, time, camera and other metadata before sharing. Results are re-encoded as new image files."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 1, maximumTotalBytes: 52428800)
        ),
        ToolCatalogEntry(
            id: .exifview,
            category: .images,
            name: LocalizedText(de: "EXIF anzeigen", en: "View EXIF"),
            route: LocalizedText(de: "/exif-anzeigen/", en: "/en/view-exif/"),
            description: LocalizedText(de: "Zeigt lokal Aufnahmezeit, Kamera, Einstellungen und einen vorhandenen Aufnahmeort aus JPG-, HEIC-, PNG-, AVIF- und TIFF-Dateien.", en: "Read capture time, camera settings and a possible GPS location locally from JPG, HEIC, PNG, AVIF and TIFF files."),
            synonymsDE: ["EXIF anzeigen", "Foto Metadaten", "GPS Standort prüfen", "Kamera Daten lesen", "Bildinfos anzeigen", "Aufnahmedatum"],
            synonymsEN: ["EXIF viewer", "photo metadata", "check GPS location", "camera info", "inspect image metadata", "photo details"],
            acceptedTypes: ["image/jpeg", "image/heic", "image/heif", "image/png", "image/avif", "image/tiff", ".jpg", ".jpeg", ".heic", ".heif", ".png", ".avif", ".tif", ".tiff"],
            producedTypes: [],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Wo & wann?", en: "where & when?"),
            note: LocalizedText(de: "Zeigt lokal Aufnahmezeit, Kamera, Einstellungen und einen vorhandenen Aufnahmeort aus JPG-, HEIC-, PNG-, AVIF- und TIFF-Dateien.", en: "Read capture time, camera settings and a possible GPS location locally from JPG, HEIC, PNG, AVIF and TIFF files."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 1, maximumTotalBytes: 52428800)
        ),
        ToolCatalogEntry(
            id: .idcopy,
            category: .images,
            name: LocalizedText(de: "Ausweiskopie", en: "ID copy"),
            route: LocalizedText(de: "/ausweiskopie-schwaerzen/", en: "/en/redact-id-copy/"),
            description: LocalizedText(de: "Das ganze Bild direkt verwenden oder optional zuschneiden, Schwärzungsbalken per Touch aufziehen und die Kopie als JPG oder A4-PDF speichern.", en: "Use the full image immediately or crop it optionally, permanently redact unnecessary details and export JPG or A4 PDF."),
            synonymsDE: ["Ausweis schwärzen", "Personalausweis Kopie", "Reisepass schwärzen", "DSGVO Ausweiskopie", "Wasserzeichen Kopie", "Daten abdecken"],
            synonymsEN: ["redact ID", "mask passport", "ID card copy", "driver license redact", "GDPR ID copy", "blur sensitive ID fields"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["image/jpeg", "application/pdf"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "schwärzen + KOPIE", en: "redact + COPY"),
            note: LocalizedText(de: "Das ganze Bild direkt verwenden oder optional zuschneiden, Schwärzungsbalken per Touch aufziehen und die Kopie als JPG oder A4-PDF speichern.", en: "Use the full image immediately or crop it optionally, permanently redact unnecessary details and export JPG or A4 PDF."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 1, maximumTotalBytes: 52428800)
        ),
        ToolCatalogEntry(
            id: .redact,
            category: .pdf,
            name: LocalizedText(de: "Schwärzen", en: "Redact"),
            route: LocalizedText(de: "/dokument-schwaerzen/", en: "/en/redact-document/"),
            description: LocalizedText(de: "Ziehe schwarze Flächen wie einen Zuschnitt über vertrauliche Stellen, verschiebe sie und passe sie mit acht Griffen genau an. Beim Export werden die Flächen Teil des Bildes; bei PDFs wird außerdem die gesamte Textebene entfernt.", en: "Draw crop-style black areas over private details, move them and resize them precisely with eight handles. The areas become part of the image on export; the complete text layer is also removed from PDFs."),
            synonymsDE: ["PDF schwärzen", "Text abdecken", "Dokument unkenntlich machen"],
            synonymsEN: ["redact PDF", "cover text", "remove private information"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif", "application/pdf", ".pdf"],
            producedTypes: ["image/jpeg", "application/pdf"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Stellen dauerhaft verdecken", en: "permanently cover details"),
            note: LocalizedText(de: "Ziehe schwarze Flächen wie einen Zuschnitt über vertrauliche Stellen, verschiebe sie und passe sie mit acht Griffen genau an. Beim Export werden die Flächen Teil des Bildes; bei PDFs wird außerdem die gesamte Textebene entfernt.", en: "Draw crop-style black areas over private details, move them and resize them precisely with eight handles. The areas become part of the image on export; the complete text layer is also removed from PDFs."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .csv,
            category: .dataOffice,
            name: LocalizedText(de: "CSV-Analyse", en: "CSV analysis"),
            route: LocalizedText(de: "/csv-analyse/", en: "/en/csv-analysis/"),
            description: LocalizedText(de: "Eine UTF-8-CSV lokal filtern, sortieren, zusammenfassen und als normalisierte CSV speichern.", en: "Filter, sort and summarise one UTF-8 CSV locally, then save a normalized CSV."),
            synonymsDE: ["CSV öffnen", "CSV filtern", "CSV Diagramm", "CSV Auswertung", "Tabellen Analyse", "CSV sortieren", "CSV Viewer"],
            synonymsEN: ["analyze CSV", "CSV viewer", "CSV chart", "CSV summary", "filter CSV", "sort CSV", "CSV statistics"],
            acceptedTypes: ["text/csv", ".csv"],
            producedTypes: ["text/csv"],
            parameters: [
                ToolParameterDefinition(
                    name: "chart",
                    kind: .enumeration,
                    values: ["bar", "line"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "csv-chart-type"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "filtern · sortieren · Diagramm", en: "filter · sort · chart"),
            note: LocalizedText(de: "CSV bleibt auf deinem Gerät. UTF-8, bis 32 MiB, 24 Mio. dekodierte Zeichen, 50.000 Zeilen, 100 Spalten und 500.000 Zellen.", en: "The CSV stays on your device. UTF-8 only, up to 32 MiB, 24 million decoded characters, 50,000 rows, 100 columns and 500,000 cells."),
            inputLimits: ToolInputLimits(maximumInputBytes: 33554432, maximumFiles: 1, maximumTotalBytes: 33554432)
        ),
        ToolCatalogEntry(
            id: .tableconvert,
            category: .dataOffice,
            name: LocalizedText(de: "CSV · Excel · JSON", en: "CSV · Excel · JSON"),
            route: LocalizedText(de: "/csv-excel-json-umwandeln/", en: "/en/convert-csv-excel-json/"),
            description: LocalizedText(de: "Eine CSV-, Excel- oder JSON-Tabelle laden und als eines der beiden anderen Formate speichern.", en: "Load a CSV, Excel or JSON table and save it as either of the other two formats."),
            synonymsDE: ["CSV zu Excel", "Excel zu CSV", "JSON zu Excel", "XLSX konvertieren"],
            synonymsEN: ["CSV to Excel", "Excel to CSV", "JSON to Excel", "convert XLSX"],
            acceptedTypes: ["text/csv", ".csv", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xlsx", "application/json", ".json"],
            producedTypes: ["text/csv", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/json"],
            parameters: [
                ToolParameterDefinition(
                    name: "format",
                    kind: .enumeration,
                    values: ["csv", "xlsx", "json"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "tableconvert-output"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "ineinander umwandeln", en: "convert between formats"),
            note: LocalizedText(de: "Web: bis 64 MiB CSV/JSON oder 256 MiB XLSX; höchstens 100 Blätter, 100.000 Zeilen und 256 Spalten je Blatt, 500.000 Zellen/32 MiB Text gesamt, 32.767 Zeichen je Zelle, JSON-Tiefe 64 und 64 MiB Ausgabe. iOS unterstützt nur begrenztes CSV ↔ flaches JSON.", en: "Web: up to 64 MiB CSV/JSON or 256 MiB XLSX; at most 100 sheets, 100,000 rows and 256 columns per sheet, 500,000 cells/32 MiB text total, 32,767 characters per cell, JSON depth 64, and 64 MiB output. iOS supports only bounded CSV ↔ flat JSON."),
            inputLimits: ToolInputLimits(maximumInputBytes: 268435456, maximumFiles: 1, maximumTotalBytes: 268435456)
        ),
        ToolCatalogEntry(
            id: .diff,
            category: .dataOffice,
            name: LocalizedText(de: "Datei-Diff", en: "File diff"),
            route: LocalizedText(de: "/datei-diff/", en: "/en/file-diff/"),
            description: LocalizedText(de: "Zwei TXT-, DOCX- oder PDF-Dateien laden und Textunterschiede Wort für Wort vergleichen. Layout und Formatierung werden nicht verglichen.", en: "Load two TXT, DOCX or PDF files and compare their extracted text word by word. Layout and formatting are not compared."),
            synonymsDE: ["Text vergleichen", "Datei Diff", "Unterschiede finden", "Word vergleichen", "PDF vergleichen", "Code Diff", "Vergleich"],
            synonymsEN: ["text diff", "compare text", "compare files", "diff checker", "compare DOCX", "compare PDF", "side by side diff"],
            acceptedTypes: ["text/*", ".txt", ".text", ".md", ".markdown", ".csv", ".tsv", ".log", ".json", ".xml", ".html", ".htm", ".css", ".js", ".mjs", ".ts", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".docx", "application/pdf", ".pdf"],
            producedTypes: [],
            parameters: [
                ToolParameterDefinition(
                    name: "view",
                    kind: .enumeration,
                    values: ["inline", "split"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "diff-inline-button"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Versionen vergleichen", en: "compare versions"),
            note: LocalizedText(de: "Zwei TXT-, DOCX- oder PDF-Dateien laden und Textunterschiede Wort für Wort vergleichen. Layout und Formatierung werden nicht verglichen.", en: "Load two TXT, DOCX or PDF files and compare their extracted text word by word. Layout and formatting are not compared."),
            inputLimits: ToolInputLimits(maximumInputBytes: 104857600, maximumFiles: 2, maximumTotalBytes: 209715200)
        ),
        ToolCatalogEntry(
            id: .qr,
            category: .everydayTech,
            name: LocalizedText(de: "QR-Code", en: "QR code"),
            route: LocalizedText(de: "/qr-code-erstellen/", en: "/en/create-qr-code/"),
            description: LocalizedText(de: "QR-Code für Link, Text oder WLAN-Zugang lokal im Browser erstellen — ohne externen QR-Dienst.", en: "Create a QR code for a link, text or Wi-Fi credentials and save it as a PNG file."),
            synonymsDE: ["QR Code erstellen", "QR Generator", "WLAN QR Code", "Link QR Code", "QR Code SVG", "QR Code PNG"],
            synonymsEN: ["QR generator", "create QR code", "WiFi QR code", "URL QR code", "QR code SVG", "offline QR code"],
            acceptedTypes: [],
            producedTypes: ["image/png"],
            parameters: [
                ToolParameterDefinition(
                    name: "mode",
                    kind: .enumeration,
                    values: ["text", "wifi"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "qr-mode"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "offline erstellen", en: "create offline"),
            note: LocalizedText(de: "QR-Code für Link, Text oder WLAN-Zugang lokal im Browser erstellen — ohne externen QR-Dienst.", en: "Create a QR code for a link, text or Wi-Fi credentials and save it as a PNG file."),
            inputLimits: nil
        ),
        ToolCatalogEntry(
            id: .password,
            category: .everydayTech,
            name: LocalizedText(de: "Passwort", en: "Password"),
            route: LocalizedText(de: "/passwort-generator/", en: "/en/password-generator/"),
            description: LocalizedText(de: "Länge und Zeichengruppen wählen, ein sicheres Zufallspasswort erzeugen und direkt kopieren. Es wird nichts gespeichert.", en: "Choose the length and character groups, generate a secure random password and copy it directly. Nothing is stored."),
            synonymsDE: ["Passwort Generator", "sicheres Passwort", "Zufallspasswort", "Passphrase", "starkes Passwort", "Web Crypto"],
            synonymsEN: ["password generator", "strong password", "random password", "passphrase", "secure password", "Web Crypto password"],
            acceptedTypes: [],
            producedTypes: [],
            parameters: [
                ToolParameterDefinition(
                    name: "length",
                    kind: .integer,
                    values: [],
                    minimum: 1,
                    maximum: 4096,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "password-length"
                ),
                ToolParameterDefinition(
                    name: "lowercase",
                    kind: .boolean,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "password-lower"
                ),
                ToolParameterDefinition(
                    name: "uppercase",
                    kind: .boolean,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "password-upper"
                ),
                ToolParameterDefinition(
                    name: "numbers",
                    kind: .boolean,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "password-numbers"
                ),
                ToolParameterDefinition(
                    name: "symbols",
                    kind: .boolean,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "password-symbols"
                ),
                ToolParameterDefinition(
                    name: "exclude_ambiguous",
                    kind: .boolean,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "password-ambiguous"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "sicher erzeugen", en: "generate securely"),
            note: LocalizedText(de: "Länge von 1 bis 4.096 Zeichen und Zeichengruppen wählen, ein sicheres Zufallspasswort erzeugen und direkt kopieren. Es wird nichts gespeichert.", en: "Choose a length from 1 to 4,096 characters and character groups, generate a secure random password and copy it directly. Nothing is stored."),
            inputLimits: nil
        ),
        ToolCatalogEntry(
            id: .passport,
            category: .images,
            name: LocalizedText(de: "Passfoto", en: "Passport photo"),
            route: LocalizedText(de: "/passfoto-erstellen/", en: "/en/create-passport-photo/"),
            description: LocalizedText(de: "Mittigen Standardausschnitt direkt verwenden oder mit Hilfslinien anpassen. Die JPG-/Papierausgabe ist kein behördlicher digitaler Übermittlungsweg für deutsche Reisepässe oder Personalausweise.", en: "Use the centred default crop or adjust it with guides. The JPG/print output is not an official digital transfer route for German passports or identity cards."),
            synonymsDE: ["Passfoto erstellen", "Biometrisches Foto", "35x45 mm", "Bewerbungsfoto zuschneiden", "Passbild Druckbogen", "10x15 Druckbogen"],
            synonymsEN: ["passport photo", "ID photo", "35x45 mm", "visa photo", "print sheet", "crop passport picture"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["image/jpeg"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "35 × 45 mm", en: "35 × 45 mm"),
            note: LocalizedText(de: "Für Anträge auf deutsche Reisepässe und Personalausweise im Inland müssen Lichtbilder seit 1. Mai 2025 digital vorliegen: aufgenommen bei der Behörde oder von einem registrierten inländischen Fotodienstleister. Bei deutschen Auslandsvertretungen können Ausnahmen gelten und Papierbilder erforderlich sein. Diese JPG-/Papierausgabe ist kein behördlicher digitaler Übermittlungsweg und prüft weder Biometrie noch Annahme; maßgeblich ist die zuständige Behörde.", en: "For German passport and identity-card applications in Germany, photos must be supplied digitally since 1 May 2025: captured at the authority or by a registered domestic photo provider. German missions abroad may apply exceptions and may require a paper photo. This JPG/print output is not an official digital transfer route and verifies neither biometrics nor acceptance; check with the responsible authority."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 1, maximumTotalBytes: 52428800)
        ),
        ToolCatalogEntry(
            id: .voice,
            category: .videoAudio,
            name: LocalizedText(de: "Sprachmemo → Text", en: "Voice memo → text"),
            route: LocalizedText(de: "/sprachmemo-in-text/", en: "/en/voice-memo-to-text/"),
            description: LocalizedText(de: "Web transkribiert lokal mit Tiny Q5_1; iOS verwendet ausschließlich die verfügbare Apple-On-Device-Spracherkennung in einer ausdrücklich gewählten Sprache, ohne gebündeltes Whisper-/Base-Modell oder Netzwerk-Ausweichweg.", en: "Web transcribes locally with Tiny Q5_1; iOS uses only available Apple on-device speech recognition in an explicitly selected language, without a bundled Whisper/Base model or network fallback."),
            synonymsDE: ["Audio zu Text", "Sprachnachricht transkribieren", "M4A in Text", "MP3 transkribieren", "Whisper lokal"],
            synonymsEN: ["audio to text", "transcribe voice message", "M4A to text", "transcribe MP3", "local Whisper"],
            acceptedTypes: ["audio/*", ".aac", ".aif", ".aiff", ".caf", ".flac", ".m4a", ".mp3", ".oga", ".ogg", ".opus", ".wav", ".wave", ".webm"],
            producedTypes: ["text/plain"],
            parameters: [
                ToolParameterDefinition(
                    name: "language",
                    kind: .enumeration,
                    values: ["auto", "de", "en", "fr", "es", "it", "pt", "nl", "pl", "tr", "uk", "ru", "ar", "zh", "ja", "ko"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "voice-language"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: nil,
            note: LocalizedText(de: "Web: ausschließlich Tiny Q5_1. RIFF/WAV wird bis 1 GiB gestreamt; browser-dekodierte komprimierte Dateien bis 32 MiB, höchstens 5 Minuten und exakt 19.200.000 Byte (19,2 MB / rund 18,31 MiB) Mono-16-kHz-Float32-PCM. iOS: Apple-lesbare Eingabe bis 1 GiB und 5 Minuten, geschützte Vorbereitung in 1-MiB-Blöcken, TXT bis 1 MiB und 10-Minuten-Watchdog; nur verfügbare Apple-On-Device-Erkennung in ausdrücklich gewählter Sprache, kein Base-/Whisper-Modell und kein Netzwerk-Ausweichweg. Kein Audio-Upload.", en: "Web: Tiny Q5_1 only. RIFF/WAV is streamed up to 1 GiB; browser-decoded compressed files up to 32 MiB, at most 5 minutes and exactly 19,200,000 bytes (19.2 MB / about 18.31 MiB) mono 16 kHz Float32 PCM. iOS: Apple-readable input up to 1 GiB and 5 minutes, protected staging in 1 MiB chunks, TXT up to 1 MiB, and a 10-minute watchdog; available Apple on-device recognition in an explicitly chosen language only, no Base/Whisper model and no network fallback. No audio upload."),
            inputLimits: ToolInputLimits(maximumInputBytes: 1073741824, maximumFiles: 1, maximumTotalBytes: 1073741824)
        ),
        ToolCatalogEntry(
            id: .cv,
            category: .dataOffice,
            name: LocalizedText(de: "Lebenslauf", en: "Résumé"),
            route: LocalizedText(de: "/lebenslauf-erstellen/", en: "/en/create-resume/"),
            description: LocalizedText(de: "Angaben eintragen, eine schlichte Vorlage wählen, die Vorschau prüfen und den Lebenslauf anschließend als A4-PDF speichern — lokal.", en: "Enter your details, choose a simple template, check the preview and then save the cleanly typeset résumé as an A4 PDF locally."),
            synonymsDE: ["CV", "Lebenslauf Vorlage", "Bewerbung", "A4 PDF", "Lebenslauf Generator"],
            synonymsEN: ["resume builder", "resume", "CV", "application", "A4 PDF template", "curriculum vitae"],
            acceptedTypes: [],
            producedTypes: ["application/pdf"],
            parameters: [
                ToolParameterDefinition(
                    name: "template",
                    kind: .enumeration,
                    values: ["clear", "line", "compact"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "cv-template"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Formular → Vorschau → PDF", en: "form → preview → PDF"),
            note: LocalizedText(de: "Angaben eintragen, eine schlichte Vorlage wählen, die Vorschau prüfen und den Lebenslauf anschließend als A4-PDF speichern — lokal.", en: "Enter your details, choose a simple template, check the preview and then save the cleanly typeset résumé as an A4 PDF locally."),
            inputLimits: nil
        ),
        ToolCatalogEntry(
            id: .favicon,
            category: .images,
            name: LocalizedText(de: "Favicon", en: "Favicon"),
            route: LocalizedText(de: "/favicon-erstellen/", en: "/en/favicon-generator/"),
            description: LocalizedText(de: "Mittigen quadratischen Standard direkt verwenden oder im Bild anpassen. Fünf PNG-Größen als ZIP oder einzeln speichern.", en: "Use the centred square default or adjust it on the image. Save five PNG sizes as a ZIP set or individual files."),
            synonymsDE: ["Favicon Generator", "Website Icon", "Apple Touch Icon", "App Icon PNG", "16x16 32x32 512x512", "Logo Favicon"],
            synonymsEN: ["favicon generator", "website icon", "apple touch icon", "app icons", "PNG favicon set", "create favicon"],
            acceptedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/heic", "image/heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".heic", ".heif"],
            producedTypes: ["image/png", "application/zip"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "PNG-Set als ZIP", en: "PNG set as ZIP"),
            note: LocalizedText(de: "Mittigen quadratischen Standard direkt verwenden oder im Bild anpassen. Fünf PNG-Größen als ZIP oder einzeln speichern.", en: "Use the centred square default or adjust it on the image. Save five PNG sizes as a ZIP set or individual files."),
            inputLimits: ToolInputLimits(maximumInputBytes: 52428800, maximumFiles: 1, maximumTotalBytes: 52428800)
        ),
        ToolCatalogEntry(
            id: .hash,
            category: .everydayTech,
            name: LocalizedText(de: "Hash-Prüfer", en: "Hash checker"),
            route: LocalizedText(de: "/sha256-hash-pruefen/", en: "/en/sha256-hash-checker/"),
            description: LocalizedText(de: "Datei auswählen, SHA-256 lokal in kleinen Blöcken ohne Produkt-Dateigrößengrenze berechnen und auf Wunsch mit dem veröffentlichten Soll-Hash vergleichen. Browser, Dateisystem und Laufzeit können dennoch praktische Grenzen setzen.", en: "Choose a file, calculate SHA-256 locally in small chunks with no product file-size cap and optionally compare it with the published expected hash. Browser, filesystem and runtime limits can still apply."),
            synonymsDE: ["SHA256", "SHA-256 prüfen", "Prüfsumme", "Checksum", "Download verifizieren", "Datei Hash berechnen"],
            synonymsEN: ["SHA256", "SHA-256", "checksum", "verify download", "file hash", "integrity check"],
            acceptedTypes: ["*/*"],
            producedTypes: [],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "SHA-256 vergleichen", en: "compare SHA-256"),
            note: LocalizedText(de: "SHA-256 läuft lokal in kleinen Blöcken ohne Produkt-Dateigrößengrenze. Browser, Dateisystem und Laufzeit können dennoch praktische Grenzen setzen.", en: "SHA-256 runs locally in small chunks with no product file-size cap. Browser, filesystem and runtime limits can still apply."),
            inputLimits: ToolInputLimits(maximumInputBytes: nil, maximumFiles: 1, maximumTotalBytes: nil)
        ),
        ToolCatalogEntry(
            id: .unittime,
            category: .everydayTech,
            name: LocalizedText(de: "Einheiten & Zeitzonen", en: "Units & time zones"),
            route: LocalizedText(de: "/einheiten-zeitzonen-rechner/", en: "/en/unit-time-zone-converter/"),
            description: LocalizedText(de: "Gängige Einheiten ohne feste Stellenkürzung oder eine lokale Uhrzeit zwischen allen vom Browser unterstützten Zeitzonen umrechnen.", en: "Convert common units without a fixed digit cut-off, or a local date and time between every time zone supported by the browser."),
            synonymsDE: ["Länge umrechnen", "Gewicht umrechnen", "Celsius Fahrenheit", "Uhrzeit New York", "Zeitzone"],
            synonymsEN: ["convert length", "convert weight", "Celsius Fahrenheit", "New York time", "time zone"],
            acceptedTypes: [],
            producedTypes: [],
            parameters: [
                ToolParameterDefinition(
                    name: "mode",
                    kind: .enumeration,
                    values: ["units", "time"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "unittime-mode"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "schnell umrechnen", en: "quick conversion"),
            note: LocalizedText(de: "Gängige Einheiten ohne feste Stellenkürzung oder eine lokale Uhrzeit zwischen allen vom Browser unterstützten Zeitzonen umrechnen.", en: "Convert common units without a fixed digit cut-off, or a local date and time between every time zone supported by the browser."),
            inputLimits: nil
        ),
        ToolCatalogEntry(
            id: .screenrecord,
            category: .everydayTech,
            name: LocalizedText(de: "Bildschirmaufnahme", en: "Screen recording"),
            route: LocalizedText(de: "/bildschirmaufnahme/", en: "/en/screen-recording/"),
            description: LocalizedText(de: "Einen vom Browser freigegebenen Bildschirm, ein Fenster oder einen Tab bis 30 Minuten lokal als Video aufnehmen.", en: "Record a screen, window or tab approved in the browser's sharing dialog locally for up to 30 minutes."),
            synonymsDE: ["Bildschirm filmen", "Tab aufnehmen", "Screen Recording", "Fenster aufnehmen"],
            synonymsEN: ["record screen", "record tab", "capture window"],
            acceptedTypes: [],
            producedTypes: ["video/mp4", "video/webm"],
            parameters: [
                ToolParameterDefinition(
                    name: "include_audio",
                    kind: .boolean,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "screenrecord-audio"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "lokal aufnehmen", en: "record locally"),
            note: LocalizedText(de: "Bis 30 Minuten oder 256 MB im Speicher; Bildschirm, Fenster oder Tab lokal aufnehmen.", en: "Up to 30 minutes or 256 MB in memory; record a screen, window or tab locally."),
            inputLimits: nil
        ),
        ToolCatalogEntry(
            id: .devicecheck,
            category: .everydayTech,
            name: LocalizedText(de: "Geräte-Test", en: "Device test"),
            route: LocalizedText(de: "/mikrofon-webcam-tastatur-test/", en: "/en/microphone-webcam-keyboard-test/"),
            description: LocalizedText(de: "Mikrofonpegel, Webcam-Bild und Tastatureingaben getrennt direkt in diesem Browser prüfen.", en: "Check microphone level, webcam image and keyboard input separately in this browser."),
            synonymsDE: ["Mikrofon testen", "Webcam testen", "Tastatur testen", "Kamera geht nicht"],
            synonymsEN: ["test microphone", "test webcam", "test keyboard", "camera not working"],
            acceptedTypes: [],
            producedTypes: [],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Mikrofon · Kamera · Tasten", en: "mic · camera · keys"),
            note: LocalizedText(de: "Mikrofonpegel, Webcam-Bild und Tastatureingaben getrennt direkt in diesem Browser prüfen.", en: "Check microphone level, webcam image and keyboard input separately in this browser."),
            inputLimits: nil
        ),
        ToolCatalogEntry(
            id: .contactfiles,
            category: .everydayTech,
            name: LocalizedText(de: "Termin & Kontakt", en: "Event & contact"),
            route: LocalizedText(de: "/ics-termin-vcard-erstellen/", en: "/en/create-ics-vcard/"),
            description: LocalizedText(de: "Einen Termin für den Kalender oder einen Kontakt als standardisierte Datei speichern.", en: "Save a calendar event or contact as a standard file that other apps can open."),
            synonymsDE: ["Kalenderdatei", "Termin exportieren", "VCF", "Kontaktdatei", "vCard"],
            synonymsEN: ["calendar file", "export event", "VCF", "contact file", "vCard"],
            acceptedTypes: [],
            producedTypes: ["text/calendar", "text/vcard"],
            parameters: [
                ToolParameterDefinition(
                    name: "mode",
                    kind: .enumeration,
                    values: ["event", "contact"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "contactfiles-mode"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "ICS oder vCard", en: "ICS or vCard"),
            note: LocalizedText(de: "Einen Termin für den Kalender oder einen Kontakt als standardisierte Datei speichern.", en: "Save a calendar event or contact as a standard file that other apps can open."),
            inputLimits: nil
        ),
        ToolCatalogEntry(
            id: .zipfiles,
            category: .everydayTech,
            name: LocalizedText(de: "ZIP packen & entpacken", en: "Create & extract ZIP"),
            route: LocalizedText(de: "/zip-erstellen-entpacken/", en: "/en/create-extract-zip/"),
            description: LocalizedText(de: "Mehrere Dateien als ZIP bündeln oder alle gewählten ZIP-Archive in einzelne lokale Downloads entpacken.", en: "Bundle several files into one ZIP or extract every selected ZIP archive into separate local downloads."),
            synonymsDE: ["ZIP erstellen", "ZIP öffnen", "Archiv entpacken", "Dateien komprimieren"],
            synonymsEN: ["create ZIP", "open ZIP", "extract archive", "compress files"],
            acceptedTypes: ["*/*", "application/zip", ".zip"],
            producedTypes: ["*/*", "application/zip"],
            parameters: [
                ToolParameterDefinition(
                    name: "mode",
                    kind: .enumeration,
                    values: ["pack", "unpack"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "zipfiles-mode"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Dateien lokal bündeln", en: "bundle files locally"),
            note: LocalizedText(de: "Mehrere Dateien als ZIP bündeln oder alle gewählten ZIP-Archive in einzelne lokale Downloads entpacken.", en: "Bundle several files into one ZIP or extract every selected ZIP archive into separate local downloads."),
            inputLimits: ToolInputLimits(maximumInputBytes: 209715200, maximumFiles: 1000, maximumTotalBytes: 524288000)
        ),
        ToolCatalogEntry(
            id: .invoice,
            category: .dataOffice,
            name: LocalizedText(de: "Rechnung erstellen", en: "Create an invoice"),
            route: LocalizedText(de: "/rechnung-erstellen/", en: "/en/invoice-generator/"),
            description: LocalizedText(de: "Rechnungsdaten und Positionen eingeben, die Vorschau prüfen und ein sauber gesetztes A4-PDF speichern.", en: "Enter invoice details and items, check the preview and save a clean A4 PDF."),
            synonymsDE: ["Kleinunternehmer Rechnung", "Rechnung PDF", "§ 19 UStG", "Honorarrechnung", "Invoice"],
            synonymsEN: ["small business invoice", "invoice PDF", "section 19 UStG", "fee invoice", "German invoice"],
            acceptedTypes: [],
            producedTypes: ["application/pdf"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Kleinunternehmer · A4-PDF", en: "small business · A4 PDF"),
            note: LocalizedText(de: "Rechnungsdaten und Positionen eingeben, die Vorschau prüfen und ein sauber gesetztes A4-PDF speichern.", en: "Enter invoice details and items, check the preview and save a clean A4 PDF."),
            inputLimits: nil
        ),
        ToolCatalogEntry(
            id: .pdfxlsx,
            category: .pdf,
            name: LocalizedText(de: "PDF → Excel", en: "PDF → Excel"),
            route: LocalizedText(de: "/pdf-in-excel/", en: "/en/pdf-to-excel/"),
            description: LocalizedText(de: "Text und einfache Tabellenzeilen in eine XLSX-Datei übernehmen. Komplexe Layouts und gescannte Seiten werden nicht originalgetreu erkannt.", en: "Transfer text and simple table rows into an XLSX file. Complex layouts and scanned pages are not reproduced faithfully."),
            synonymsDE: ["PDF Tabelle Excel", "PDF XLSX", "Tabelle extrahieren", "PDF konvertieren"],
            synonymsEN: ["PDF table Excel", "PDF XLSX", "extract table", "convert PDF"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "einfache Tabellen übernehmen", en: "transfer simple tables"),
            note: LocalizedText(de: "Text und einfache Tabellenzeilen in eine XLSX-Datei übernehmen. Komplexe Layouts und gescannte Seiten werden nicht originalgetreu erkannt.", en: "Transfer text and simple table rows into an XLSX file. Complex layouts and scanned pages are not reproduced faithfully."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .pdfembeddedimages,
            category: .pdf,
            name: LocalizedText(de: "Bilder aus PDF", en: "Images from PDF"),
            route: LocalizedText(de: "/bilder-aus-pdf-extrahieren/", en: "/en/extract-images-from-pdf/"),
            description: LocalizedText(de: "Eingebettete Rasterbilder aus der PDF holen. Das Werkzeug exportiert die Bilder selbst, nicht gerenderte vollständige Seiten.", en: "Take embedded raster images out of a PDF. This tool exports the images themselves, not rendered complete pages."),
            synonymsDE: ["PDF Bilder extrahieren", "Fotos aus PDF", "PDF Bild speichern", "eingebettete Bilder"],
            synonymsEN: ["extract PDF images", "photos from PDF", "save PDF image", "embedded images"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["image/png", "application/zip"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "eingebettete PNGs extrahieren", en: "extract embedded PNGs"),
            note: LocalizedText(de: "Web: eigenständige, von PDF.js dekodierte Rasterbilder aus dem Seiteninhalt, nicht gerenderte Seiten, Anmerkungen oder original codierte Streams. Bis 250 Seiten, 2.000 Bildoperationen, 100 Ausgaben, je 4.096 px / 8 MP, zusammen 24 MP und 64 MiB PNG; fünf Minuten Gesamtlaufzeit. Uneindeutige Inline-Bildatlanten werden ausgelassen.", en: "Web: standalone PDF.js-decoded raster images from page content, not rendered pages, annotations or original encoded streams. Up to 250 pages, 2,000 image operations, 100 outputs, 4,096 px / 8 MP each, 24 MP combined, 64 MiB total PNG and five minutes overall. Ambiguous inline-image atlases are skipped."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .tablemerge,
            category: .dataOffice,
            name: LocalizedText(de: "Tabellen zusammenführen", en: "Merge tables"),
            route: LocalizedText(de: "/tabellen-zusammenfuehren/", en: "/en/merge-tables/"),
            description: LocalizedText(de: "CSV- und XLSX-Tabellen im isolierten lokalen Worker anhängen oder nach einer gemeinsamen Schlüsselspalte deduplizieren.", en: "Append CSV and XLSX tables or deduplicate them by a shared key column in an isolated local worker."),
            synonymsDE: ["CSV zusammenführen", "Excel kombinieren", "Tabellen deduplizieren", "Duplikate entfernen", "Dateien anhängen"],
            synonymsEN: ["merge CSV", "combine Excel", "deduplicate tables", "remove duplicates", "append files"],
            acceptedTypes: ["text/csv", ".csv", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xlsx"],
            producedTypes: ["text/csv"],
            parameters: [
                ToolParameterDefinition(
                    name: "mode",
                    kind: .enumeration,
                    values: ["append", "deduplicate"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "tablemerge-mode"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "CSV/XLSX · deduplizieren", en: "CSV/XLSX · deduplicate"),
            note: LocalizedText(de: "CSV- und XLSX-Tabellen im isolierten lokalen Worker anhängen oder nach einer gemeinsamen Schlüsselspalte deduplizieren.", en: "Append CSV and XLSX tables or deduplicate them by a shared key column in an isolated local worker."),
            inputLimits: ToolInputLimits(maximumInputBytes: 16777216, maximumFiles: 20, maximumTotalBytes: 33554432)
        ),
        ToolCatalogEntry(
            id: .pdfpassword,
            category: .pdf,
            name: LocalizedText(de: "PDF-Passwort", en: "PDF password"),
            route: LocalizedText(de: "/pdf-passwort-setzen-entfernen/", en: "/en/set-remove-pdf-password/"),
            description: LocalizedText(de: "Eine PDF mit einem neuen Passwort schützen oder den Schutz mit dem bekannten Passwort entfernen.", en: "Protect a PDF with a new password or remove its protection with the known password."),
            synonymsDE: ["PDF schützen", "PDF entsperren", "Passwort entfernen", "PDF verschlüsseln", "AES-256"],
            synonymsEN: ["protect PDF", "unlock PDF", "remove password", "encrypt PDF", "AES-256"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["application/pdf"],
            parameters: [
                ToolParameterDefinition(
                    name: "mode",
                    kind: .enumeration,
                    values: ["encrypt", "decrypt"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "pdfpassword-encrypt"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "setzen oder entfernen", en: "set or remove"),
            note: LocalizedText(de: "Eine PDF mit einem neuen Passwort schützen oder den Schutz mit dem bekannten Passwort entfernen.", en: "Protect a PDF with a new password or remove its protection with the known password."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .pdfdocx,
            category: .pdf,
            name: LocalizedText(de: "PDF → Word", en: "PDF → Word"),
            route: LocalizedText(de: "/pdf-in-word/", en: "/en/pdf-to-word/"),
            description: LocalizedText(de: "Extrahierbaren PDF-Text seitenweise in eine schlichte DOCX-Datei übernehmen. Layout, Bilder und Schriften werden nicht nachgebaut.", en: "Transfer extractable PDF text page by page into a simple DOCX file. Layout, images and fonts are not rebuilt."),
            synonymsDE: ["PDF Word", "PDF DOCX", "PDF Text übernehmen", "PDF konvertieren"],
            synonymsEN: ["PDF Word", "PDF DOCX", "transfer PDF text", "convert PDF"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Text als DOCX übernehmen", en: "transfer text to DOCX"),
            note: LocalizedText(de: "Extrahierbaren PDF-Text seitenweise in eine schlichte DOCX-Datei übernehmen. Layout, Bilder und Schriften werden nicht nachgebaut.", en: "Transfer extractable PDF text page by page into a simple DOCX file. Layout, images and fonts are not rebuilt."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .videocompress,
            category: .videoAudio,
            name: LocalizedText(de: "Video verkleinern", en: "Compress video"),
            route: LocalizedText(de: "/video-komprimieren/", en: "/en/compress-video/"),
            description: LocalizedText(de: "Lokal auf deinem Gerät: Im Web werden nur browser-dekodierbare Videos neu gerendert; iOS kann je nach Werkzeug zusätzliche native Formate und Ausgaben anbieten.", en: "Local on your device: on the web, only browser-decodable video is re-rendered; iOS may offer additional native formats and outputs depending on the tool."),
            synonymsDE: ["Video komprimieren", "WhatsApp 16 MB", "MOV verkleinern", "MP4 zu groß", "Zielgröße"],
            synonymsEN: ["compress video", "WhatsApp 16 MB", "shrink MOV", "MP4 too large", "target size"],
            acceptedTypes: ["video/*", ".3g2", ".3gp", ".avi", ".flv", ".m2ts", ".m4v", ".mkv", ".mov", ".mp4", ".mpeg", ".mpg", ".mts", ".ogv", ".ts", ".webm", ".wmv"],
            producedTypes: ["video/mp4", "video/webm"],
            parameters: [
                ToolParameterDefinition(
                    name: "target_mb",
                    kind: .number,
                    values: [],
                    minimum: 0.001,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "videocompress-custom"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Web: MP4/WebM nach Laufzeit", en: "Web: runtime MP4/WebM"),
            note: LocalizedText(de: "Web: nur browser-dekodierbare Videoeingaben; die Ausgabe wird in Echtzeit neu gerendert und ist nur als vom Laufzeitsystem unterstütztes MP4 oder WebM verfügbar, nicht als zugesichertes MOV. Eingabe höchstens 512 MiB und 600 s; Pixel-, Frame- und Ausgabegrenzen werden vor der Verarbeitung geprüft. iOS: unterstützte native Formate und Ausgaben können abweichen. Kein Upload.", en: "Web: browser-decodable video input only; output is re-rendered in real time and is available only as runtime-supported MP4 or WebM, not guaranteed MOV. Input is limited to 512 MiB and 600 s; pixel, frame and output limits are checked before processing. iOS: supported native formats and outputs may differ. No upload."),
            inputLimits: ToolInputLimits(maximumInputBytes: 536870912, maximumFiles: 1, maximumTotalBytes: 536870912)
        ),
        ToolCatalogEntry(
            id: .pdfa,
            category: .pdf,
            name: LocalizedText(de: "PDF/A vorbereiten", en: "Prepare PDF/A"),
            route: LocalizedText(de: "/pdfa-erstellen/", en: "/en/create-pdfa/"),
            description: LocalizedText(de: "PDF-Seiten statisch neu aufbauen und mit PDF/A-2b-Kennzeichnung sowie lokalem sRGB-Ausgabeprofil versehen — vorbereitet, nicht validiert.", en: "Rebuild PDF pages statically and add PDF/A-2b identification plus a local sRGB output profile — prepared, not validated."),
            synonymsDE: ["PDF in PDF/A", "PDF A", "PDF/A-2b", "Archiv PDF", "Langzeitarchivierung", "PDF standardisieren"],
            synonymsEN: ["convert PDF to PDF/A", "PDF/A converter", "PDF/A-2b", "archive PDF", "long-term archive", "standardize PDF"],
            acceptedTypes: ["application/pdf", ".pdf"],
            producedTypes: ["application/pdf"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "PDF/A-2b · statische Seiten", en: "PDF/A-2b · static pages"),
            note: LocalizedText(de: "PDF-Seiten statisch neu aufbauen und mit PDF/A-2b-Kennzeichnung sowie lokalem sRGB-Ausgabeprofil versehen — vorbereitet, nicht validiert.", en: "Rebuild PDF pages statically and add PDF/A-2b identification plus a local sRGB output profile — prepared, not validated."),
            inputLimits: ToolInputLimits(maximumInputBytes: 157286400, maximumFiles: 1, maximumTotalBytes: 157286400)
        ),
        ToolCatalogEntry(
            id: .videoconvert,
            category: .videoAudio,
            name: LocalizedText(de: "Video konvertieren", en: "Convert video"),
            route: LocalizedText(de: "/video-konvertieren/", en: "/en/convert-video/"),
            description: LocalizedText(de: "Lokal auf deinem Gerät: Im Web werden nur browser-dekodierbare Videos neu gerendert; iOS kann je nach Werkzeug zusätzliche native Formate und Ausgaben anbieten.", en: "Local on your device: on the web, only browser-decodable video is re-rendered; iOS may offer additional native formats and outputs depending on the tool."),
            synonymsDE: ["MOV in MP4", "MP4 in WebM", "WebM in MP4", "Videoformat ändern", "iPhone Video"],
            synonymsEN: ["MOV to MP4", "MP4 to WebM", "WebM to MP4", "change video format", "iPhone video"],
            acceptedTypes: ["video/*", ".3g2", ".3gp", ".avi", ".flv", ".m2ts", ".m4v", ".mkv", ".mov", ".mp4", ".mpeg", ".mpg", ".mts", ".ogv", ".ts", ".webm", ".wmv"],
            producedTypes: ["video/mp4", "video/quicktime", "video/webm"],
            parameters: [
                ToolParameterDefinition(
                    name: "format",
                    kind: .enumeration,
                    values: ["mp4", "mov", "webm"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "videoconvert-format"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Web: MP4/WebM nach Laufzeit", en: "Web: runtime MP4/WebM"),
            note: LocalizedText(de: "Web: nur browser-dekodierbare Videoeingaben; die Ausgabe wird in Echtzeit neu gerendert und ist nur als vom Laufzeitsystem unterstütztes MP4 oder WebM verfügbar, nicht als zugesichertes MOV. Eingabe höchstens 512 MiB und 600 s; Pixel-, Frame- und Ausgabegrenzen werden vor der Verarbeitung geprüft. iOS: unterstützte native Formate und Ausgaben können abweichen. Kein Upload.", en: "Web: browser-decodable video input only; output is re-rendered in real time and is available only as runtime-supported MP4 or WebM, not guaranteed MOV. Input is limited to 512 MiB and 600 s; pixel, frame and output limits are checked before processing. iOS: supported native formats and outputs may differ. No upload."),
            inputLimits: ToolInputLimits(maximumInputBytes: 536870912, maximumFiles: 1, maximumTotalBytes: 536870912)
        ),
        ToolCatalogEntry(
            id: .videoaudio,
            category: .videoAudio,
            name: LocalizedText(de: "Ton aus Video", en: "Audio from video"),
            route: LocalizedText(de: "/ton-aus-video-extrahieren/", en: "/en/extract-audio-from-video/"),
            description: LocalizedText(de: "Web rendert Ton aus einem browser-dekodierbaren Video bis 300 s lokal als PCM-WAV neu; iOS kodiert die erste Apple-lesbare Tonspur als AAC in M4A. Keine Plattform bietet hier MP3.", en: "Web re-renders audio from a browser-decodable video up to 300 s locally as PCM WAV; iOS re-encodes the first Apple-readable audio track as AAC in M4A. Neither platform offers MP3 here."),
            synonymsDE: ["Video WAV", "Tonspur extrahieren", "MOV Ton speichern", "Audio aus MP4", "Video zu M4A"],
            synonymsEN: ["video WAV", "extract audio track", "save MOV audio", "audio from MP4", "video to M4A"],
            acceptedTypes: ["video/*", ".3g2", ".3gp", ".avi", ".flv", ".m2ts", ".m4v", ".mkv", ".mov", ".mp4", ".mpeg", ".mpg", ".mts", ".ogv", ".ts", ".webm", ".wmv"],
            producedTypes: ["audio/wav", "audio/mp4"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Web: PCM-WAV · iOS: AAC-M4A", en: "Web: PCM WAV · iOS: AAC M4A"),
            note: LocalizedText(de: "Web: browser-dekodierbare Videos und ausschließlich PCM-WAV-Ausgabe. Rohvideo bis 512 MiB und 300 s; 4096 px je Kante / 8.847.360 Pixel, 115 MiB dekodiertes PCM und 128 MiB WAV einschließlich Header. iOS: Eingabe bis 512 MiB; die erste Apple-lesbare Tonspur muss höchstens 2 Stunden und 1–8 Kanäle bei 8–192 kHz haben und wird geräteabhängig neu als AAC-M4A bis 1 GiB kodiert. Videogeometrie gilt für diesen Audiopfad nicht; keine Bitrate-Auswahl und kein MP3. Kein Datei-Upload.", en: "Web: browser-decodable video and PCM WAV output only. Raw video up to 512 MiB and 300 s; 4096 px per edge / 8,847,360 pixels, 115 MiB decoded PCM and 128 MiB WAV including its header. iOS: input up to 512 MiB; the first Apple-readable audio track must be at most 2 hours with 1–8 channels at 8–192 kHz and is re-encoded as AAC M4A up to 1 GiB when the device supports export. Video geometry does not apply to this audio path; no bitrate choice and no MP3. No file upload."),
            inputLimits: ToolInputLimits(maximumInputBytes: 536870912, maximumFiles: 1, maximumTotalBytes: 536870912)
        ),
        ToolCatalogEntry(
            id: .videotrim,
            category: .videoAudio,
            name: LocalizedText(de: "Video zuschneiden", en: "Trim video"),
            route: LocalizedText(de: "/video-zuschneiden/", en: "/en/trim-video/"),
            description: LocalizedText(de: "Lokal auf deinem Gerät: Im Web werden nur browser-dekodierbare Videos neu gerendert; iOS kann je nach Werkzeug zusätzliche native Formate und Ausgaben anbieten.", en: "Local on your device: on the web, only browser-decodable video is re-rendered; iOS may offer additional native formats and outputs depending on the tool."),
            synonymsDE: ["Video schneiden", "Clip kürzen", "Anfang entfernen", "Ende entfernen", "MOV zuschneiden"],
            synonymsEN: ["cut video", "shorten clip", "remove beginning", "remove ending", "trim MOV"],
            acceptedTypes: ["video/*", ".3g2", ".3gp", ".avi", ".flv", ".m2ts", ".m4v", ".mkv", ".mov", ".mp4", ".mpeg", ".mpg", ".mts", ".ogv", ".ts", ".webm", ".wmv"],
            producedTypes: ["video/mp4", "video/webm"],
            parameters: [
                ToolParameterDefinition(
                    name: "start",
                    kind: .string,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: 32,
                    pattern: "^\\s*\\d+(?:(?::[0-5]?\\d){1,2}|(?:[.,]\\d{1,3})?)\\s*$",
                    controlID: "videotrim-start"
                ),
                ToolParameterDefinition(
                    name: "end",
                    kind: .string,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: 32,
                    pattern: "^\\s*\\d+(?:(?::[0-5]?\\d){1,2}|(?:[.,]\\d{1,3})?)\\s*$",
                    controlID: "videotrim-end"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Web: MP4/WebM nach Laufzeit", en: "Web: runtime MP4/WebM"),
            note: LocalizedText(de: "Web: nur browser-dekodierbare Videoeingaben; die Ausgabe wird in Echtzeit neu gerendert und ist nur als vom Laufzeitsystem unterstütztes MP4 oder WebM verfügbar, nicht als zugesichertes MOV. Eingabe höchstens 512 MiB und 600 s; Pixel-, Frame- und Ausgabegrenzen werden vor der Verarbeitung geprüft. iOS: unterstützte native Formate und Ausgaben können abweichen. Kein Upload.", en: "Web: browser-decodable video input only; output is re-rendered in real time and is available only as runtime-supported MP4 or WebM, not guaranteed MOV. Input is limited to 512 MiB and 600 s; pixel, frame and output limits are checked before processing. iOS: supported native formats and outputs may differ. No upload."),
            inputLimits: ToolInputLimits(maximumInputBytes: 536870912, maximumFiles: 1, maximumTotalBytes: 536870912)
        ),
        ToolCatalogEntry(
            id: .videogif,
            category: .videoAudio,
            name: LocalizedText(de: "Video → GIF", en: "Video → GIF"),
            route: LocalizedText(de: "/video-in-gif/", en: "/en/video-to-gif/"),
            description: LocalizedText(de: "Lokal auf deinem Gerät: Im Web werden nur browser-dekodierbare Videos neu gerendert; iOS kann je nach Werkzeug zusätzliche native Formate und Ausgaben anbieten.", en: "Local on your device: on the web, only browser-decodable video is re-rendered; iOS may offer additional native formats and outputs depending on the tool."),
            synonymsDE: ["Video GIF", "MOV als GIF", "MP4 in GIF", "animiertes Bild", "GIF erstellen"],
            synonymsEN: ["video GIF", "MOV as GIF", "MP4 to GIF", "animated image", "create GIF"],
            acceptedTypes: ["video/*", ".3g2", ".3gp", ".avi", ".flv", ".m2ts", ".m4v", ".mkv", ".mov", ".mp4", ".mpeg", ".mpg", ".mts", ".ogv", ".ts", ".webm", ".wmv"],
            producedTypes: ["image/gif"],
            parameters: [
                ToolParameterDefinition(
                    name: "start_seconds",
                    kind: .number,
                    values: [],
                    minimum: 0,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "videogif-start"
                ),
                ToolParameterDefinition(
                    name: "duration_seconds",
                    kind: .number,
                    values: [],
                    minimum: 0.1,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "videogif-duration"
                ),
                ToolParameterDefinition(
                    name: "fps",
                    kind: .integer,
                    values: [],
                    minimum: 1,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "videogif-fps"
                ),
                ToolParameterDefinition(
                    name: "width",
                    kind: .integer,
                    values: [],
                    minimum: 1,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "videogif-width"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Web: GIF89a · 30 s", en: "Web: GIF89a · 30 s"),
            note: LocalizedText(de: "Web: nur browser-dekodierbare Videoeingaben; lokal als geprüftes GIF89a ohne Ton neu gerendert. Maximal 512 MiB/600 s Quelle, 30 s, 450 Frames, 640 px Kante und 64 MiB GIF. iOS kann andere native Ausgaben anbieten. Kein Upload.", en: "Web: browser-decodable video input only; re-rendered locally as verified GIF89a without audio. At most 512 MiB/600 s source, 30 s, 450 frames, 640 px per edge and 64 MiB GIF. iOS may offer other native outputs. No upload."),
            inputLimits: ToolInputLimits(maximumInputBytes: 536870912, maximumFiles: 1, maximumTotalBytes: 536870912)
        ),
        ToolCatalogEntry(
            id: .videomute,
            category: .videoAudio,
            name: LocalizedText(de: "Video stummschalten", en: "Mute video"),
            route: LocalizedText(de: "/video-stummschalten/", en: "/en/mute-video/"),
            description: LocalizedText(de: "Unterstützte WebM-Videos lokal ohne Neucodierung stummschalten; andere browser-dekodierbare Quellen nutzen ein geprüftes Neurendering. Kein Upload.", en: "Mute supported WebM videos locally without re-encoding; other browser-decodable sources use a verified re-rendering fallback. No upload."),
            synonymsDE: ["Ton aus Video entfernen", "Video ohne Ton", "MP4 stumm", "MOV stummschalten", "Audio löschen"],
            synonymsEN: ["remove audio from video", "video without sound", "mute MP4", "mute MOV", "delete audio"],
            acceptedTypes: ["video/*", ".3g2", ".3gp", ".avi", ".flv", ".m2ts", ".m4v", ".mkv", ".mov", ".mp4", ".mpeg", ".mpg", ".mts", ".ogv", ".ts", ".webm", ".wmv"],
            producedTypes: ["video/mp4", "video/webm"],
            parameters: [

            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "WebM verlustfrei · sonst Laufzeit", en: "lossless WebM · runtime fallback"),
            note: LocalizedText(de: "Web: Bei unterstütztem WebM entfernt ein eigener begrenzter Containerpfad alle Audiospuren, ohne codierte Videopakete oder Quellauflösung zu verändern. Andere browser-dekodierbare Quellen werden lokal als laufzeitunterstütztes MP4/WebM neu gerendert. Eingabe höchstens 512 MiB und 600 s; höchstens 36.000 Videopakete/Frames und 256 MiB Ausgabe. Der Rückfall ist zusätzlich auf 1920 px je Kante / 2.073.600 Pixel begrenzt. iOS kann abweichen. Kein Upload.", en: "Web: for supported WebM, a first-party bounded container path removes every audio track without changing encoded video packets or source resolution. Other browser-decodable sources are re-rendered locally as runtime-supported MP4/WebM. Input is capped at 512 MiB and 600 s; at most 36,000 video packets/frames and 256 MiB output. The fallback is additionally capped at 1,920 px per edge / 2,073,600 pixels. iOS may differ. No upload."),
            inputLimits: ToolInputLimits(maximumInputBytes: 536870912, maximumFiles: 1, maximumTotalBytes: 536870912)
        ),
        ToolCatalogEntry(
            id: .videosocial,
            category: .videoAudio,
            name: LocalizedText(de: "Video für Social", en: "Video for social"),
            route: LocalizedText(de: "/video-format-social/", en: "/en/social-video-format/"),
            description: LocalizedText(de: "Lokal auf deinem Gerät: Im Web werden nur browser-dekodierbare Videos neu gerendert; iOS kann je nach Werkzeug zusätzliche native Formate und Ausgaben anbieten.", en: "Local on your device: on the web, only browser-decodable video is re-rendered; iOS may offer additional native formats and outputs depending on the tool."),
            synonymsDE: ["Reels", "TikTok", "YouTube Shorts", "Video Hochformat", "Video 9:16", "Video quadratisch", "Social Media Video"],
            synonymsEN: ["Reels", "TikTok", "YouTube Shorts", "vertical video", "9:16 video", "square video", "social media video"],
            acceptedTypes: ["video/*", ".3g2", ".3gp", ".avi", ".flv", ".m2ts", ".m4v", ".mkv", ".mov", ".mp4", ".mpeg", ".mpg", ".mts", ".ogv", ".ts", ".webm", ".wmv"],
            producedTypes: ["video/mp4", "video/webm"],
            parameters: [
                ToolParameterDefinition(
                    name: "preset",
                    kind: .enumeration,
                    values: ["vertical", "square"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "videosocial-format"
                ),
                ToolParameterDefinition(
                    name: "fit",
                    kind: .enumeration,
                    values: ["fill", "fit"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "videosocial-mode"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Web: MP4/WebM nach Laufzeit", en: "Web: runtime MP4/WebM"),
            note: LocalizedText(de: "Web: nur browser-dekodierbare Videoeingaben; die Ausgabe wird in Echtzeit neu gerendert und ist nur als vom Laufzeitsystem unterstütztes MP4 oder WebM verfügbar, nicht als zugesichertes MOV. Eingabe höchstens 512 MiB und 600 s; Pixel-, Frame- und Ausgabegrenzen werden vor der Verarbeitung geprüft. iOS: unterstützte native Formate und Ausgaben können abweichen. Kein Upload.", en: "Web: browser-decodable video input only; output is re-rendered in real time and is available only as runtime-supported MP4 or WebM, not guaranteed MOV. Input is limited to 512 MiB and 600 s; pixel, frame and output limits are checked before processing. iOS: supported native formats and outputs may differ. No upload."),
            inputLimits: ToolInputLimits(maximumInputBytes: 536870912, maximumFiles: 1, maximumTotalBytes: 536870912)
        ),
        ToolCatalogEntry(
            id: .audioprocess,
            category: .videoAudio,
            name: LocalizedText(de: "Audio bearbeiten", en: "Process audio"),
            route: LocalizedText(de: "/audio-konvertieren-schneiden/", en: "/en/convert-trim-audio/"),
            description: LocalizedText(de: "Web: browser-dekodierbares Audio lokal schneiden oder auf −1 dBFS Peak normalisieren und ausschließlich als PCM-WAV speichern. iOS schneidet die erste Apple-lesbare Tonspur optional und speichert AAC-M4A ohne Normalisierung.", en: "Web: trim browser-decodable audio or peak-normalize it to −1 dBFS and save PCM WAV only. iOS optionally trims the first Apple-readable track and saves AAC M4A without normalization."),
            synonymsDE: ["Audio konvertieren", "MP3 schneiden", "M4A schneiden", "Audio normalisieren", "Audio trimmen"],
            synonymsEN: ["convert audio", "trim MP3", "trim M4A", "normalize audio", "trim audio"],
            acceptedTypes: ["audio/*", ".aac", ".ac3", ".aif", ".aiff", ".alac", ".amr", ".ape", ".caf", ".flac", ".m4a", ".m4b", ".mp3", ".oga", ".ogg", ".opus", ".wav", ".wma", ".wv"],
            producedTypes: ["audio/wav", "audio/mp4"],
            parameters: [
                ToolParameterDefinition(
                    name: "start",
                    kind: .string,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: 32,
                    pattern: "^\\s*\\d+(?:(?::[0-5]?\\d){1,2}|(?:[.,]\\d{1,3})?)\\s*$",
                    controlID: "audioprocess-start"
                ),
                ToolParameterDefinition(
                    name: "end",
                    kind: .string,
                    values: [],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: 32,
                    pattern: "^\\s*\\d+(?:(?::[0-5]?\\d){1,2}|(?:[.,]\\d{1,3})?)\\s*$",
                    controlID: "audioprocess-end"
                ),
                ToolParameterDefinition(
                    name: "volume",
                    kind: .enumeration,
                    values: ["unchanged", "normalize"],
                    minimum: nil,
                    maximum: nil,
                    maximumLength: nil,
                    pattern: nil,
                    controlID: "audioprocess-volume"
                )
            ],
            isLocalProcessing: true,
            webStatus: .ready,
            sublabel: LocalizedText(de: "Web: WAV + Peak · iOS: AAC-M4A", en: "Web: WAV + peak · iOS: AAC M4A"),
            note: LocalizedText(de: "Web: browser-dekodierbares Audio schneiden oder auf −1 dBFS Spitze normalisieren, ausschließlich PCM-WAV; maximal 256 MiB und 300 s, der dekodierte/verarbeitete PCM- und WAV-Pfad höchstens 2 Kanäle bei 48 kHz, 115 MiB PCM und 128 MiB WAV. iOS: Eingabe bis 256 MiB und 2 Stunden; die erste Eingabespur muss 1–8 Kanäle bei 8–192 kHz haben, die AAC-M4A-Ausgabe darf 512 MiB erreichen und muss diese Quellparameter nicht erhalten. Optional schneiden, ohne Formatwahl, MP3/WAV oder Normalisierung. Kein Datei-Upload.", en: "Web: trim browser-decodable audio or peak-normalize to −1 dBFS, PCM WAV only; at most 256 MiB and 300 s, with the decoded/processed PCM and WAV path capped at 2 channels and 48 kHz, 115 MiB PCM, and 128 MiB WAV. iOS: input up to 256 MiB and 2 hours; the first input track must have 1–8 channels at 8–192 kHz, AAC M4A output may reach 512 MiB, and need not preserve those source parameters. Optional trimming, without format choice, MP3/WAV, or normalization. No file upload."),
            inputLimits: ToolInputLimits(maximumInputBytes: 268435456, maximumFiles: 1, maximumTotalBytes: 268435456)
        )
    ]

    public static let byID: [ToolID: ToolCatalogEntry] = Dictionary(
        uniqueKeysWithValues: all.map { ($0.id, $0) }
    )

    public static let allowedParameterNames: [ToolID: Set<String>] = [
        .convert: ["to"],
        .shrink: ["target_kb"],
        .wm: ["position", "opacity"],
        .social: ["preset"],
        .imageedit: ["crop", "orientation", "format"],
        .imageresize: ["mode", "width", "height", "lock_aspect_ratio", "format"],
        .upscale: ["format"],
        .background: [],
        .imagecollage: ["layout", "format"],
        .imagecolors: ["scheme"],
        .img2pdf: [],
        .merge: [],
        .pdfsplit: ["mode", "ranges"],
        .pdfextract: ["pages"],
        .pdfimages: ["format", "dpi"],
        .pdftext: [],
        .pdfcompare: ["view"],
        .form: ["flatten"],
        .scan: ["mode", "intensity"],
        .sign: ["source", "page", "position", "size_percent"],
        .pdfpages: [],
        .pdfwatermark: ["position", "opacity"],
        .pdfnumbers: ["position", "start", "format"],
        .pdfmetadata: ["remove_all"],
        .pdfcompress: ["target_kb", "mode"],
        .ocr: [],
        .ki: ["real", "edit", "kontext", "image_type", "visible_label", "position", "style", "size"],
        .exif: [],
        .exifview: [],
        .idcopy: [],
        .redact: [],
        .csv: ["chart"],
        .tableconvert: ["format"],
        .diff: ["view"],
        .qr: ["mode"],
        .password: ["length", "lowercase", "uppercase", "numbers", "symbols", "exclude_ambiguous"],
        .passport: [],
        .voice: ["language"],
        .cv: ["template"],
        .favicon: [],
        .hash: [],
        .unittime: ["mode"],
        .screenrecord: ["include_audio"],
        .devicecheck: [],
        .contactfiles: ["mode"],
        .zipfiles: ["mode"],
        .invoice: [],
        .pdfxlsx: [],
        .pdfembeddedimages: [],
        .tablemerge: ["mode"],
        .pdfpassword: ["mode"],
        .pdfdocx: [],
        .videocompress: ["target_mb"],
        .pdfa: [],
        .videoconvert: ["format"],
        .videoaudio: [],
        .videotrim: ["start", "end"],
        .videogif: ["start_seconds", "duration_seconds", "fps", "width"],
        .videomute: [],
        .videosocial: ["preset", "fit"],
        .audioprocess: ["start", "end", "volume"]
    ]

    public static func filteredParameters(
        for toolID: ToolID,
        from values: [String: String]
    ) -> [String: String] {
        guard let entry = byID[toolID] else { return [:] }
        let definitions = Dictionary(
            uniqueKeysWithValues: entry.parameters.map { ($0.name, $0) }
        )
        return values.filter { name, value in
            definitions[name]?.accepts(value) == true
        }
    }
}
