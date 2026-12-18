import { handleUpload } from "../../../../lib/upload"

export const POST = (req: Request) => handleUpload(req, "dispute")
