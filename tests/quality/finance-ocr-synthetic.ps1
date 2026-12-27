# Isolated synthetic fixture only. No file inputs, external services, credentials or ledger.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language,Windows.Foundation,ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetGenericArguments().Count -eq 1
} | Select-Object -First 1

function Receive-ReceiptOperation($Operation, [type]$ResultType) {
    $job = $asTask.MakeGenericMethod($ResultType).Invoke($null,@($Operation))
    return $job.GetAwaiter().GetResult()
}

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-GB'))
if (-not $engine) { throw 'English OCR unavailable. Use manual entry.' }
$image = [System.Drawing.Bitmap]::new(820,560)
$graphics = [System.Drawing.Graphics]::FromImage($image)
$font = [System.Drawing.Font]::new('Arial',30)
$memory = [System.IO.MemoryStream]::new()
try {
    $graphics.Clear([System.Drawing.Color]::White)
    $top = 32
    foreach ($line in @('EXAMPLE SPORTS','SYNTHETIC RECEIPT','27/12/2026','Training cones 20.00','VAT 4.00','TOTAL GBP 24.00')) {
        $graphics.DrawString($line,$font,[System.Drawing.Brushes]::Black,32,$top)
        $top += 82
    }
    $image.Save($memory,[System.Drawing.Imaging.ImageFormat]::Png)
    $memory.Position=0
    $stream=[System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($memory)
    $decoder=Receive-ReceiptOperation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap=Receive-ReceiptOperation ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $result=Receive-ReceiptOperation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    [PSCustomObject]@{lines=@($result.Lines | ForEach-Object { $_.Text });png=[Convert]::ToBase64String($memory.ToArray())} | ConvertTo-Json -Compress
} finally {
    $graphics.Dispose()
    $font.Dispose()
    $image.Dispose()
    $memory.Dispose()
}
