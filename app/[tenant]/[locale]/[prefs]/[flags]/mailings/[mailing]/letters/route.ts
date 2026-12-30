import { lettersPage } from '@fairgarden/delivery/lib/letters-page'

type Params = { params: Promise<{ tenant: string; locale: string; mailing: string }> }

/** The same of one mailing's. */
export const GET = async (request: Request, { params }: Params) => lettersPage(request, await params)
