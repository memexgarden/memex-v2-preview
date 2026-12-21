import type {
    PdfIngestionInitializeInput,
    PdfIngestionInitializeOutput,
    PdfIngestionRunnerServiceInterface,
} from './index'

export class TestPdfIngestionRunnerService implements PdfIngestionRunnerServiceInterface {
    readonly initializePdfSourceCalls: PdfIngestionInitializeInput[] = []
    private nextInitializePdfSource:
        | ((
              input: PdfIngestionInitializeInput,
          ) => Promise<PdfIngestionInitializeOutput>)
        | undefined

    setInitializePdfSourceHandler(
        handler: (
            input: PdfIngestionInitializeInput,
        ) => Promise<PdfIngestionInitializeOutput>,
    ): void {
        this.nextInitializePdfSource = handler
    }

    async initializePdfSource(
        input: PdfIngestionInitializeInput,
    ): Promise<PdfIngestionInitializeOutput> {
        this.initializePdfSourceCalls.push(input)
        if (!this.nextInitializePdfSource) {
            throw new Error('Test PDF ingestion initialize handler not set')
        }

        return this.nextInitializePdfSource(input)
    }
}
