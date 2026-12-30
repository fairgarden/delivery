import { lettersPage } from '@fairgarden/delivery/lib/letters-page'

type Params = { params: Promise<{ tenant: string; locale: string }> }

/** Every letter there is to mail, one after another, to print all at once. */
export const GET = async (request: Request, { params }: Params) => lettersPage(request, await params)
