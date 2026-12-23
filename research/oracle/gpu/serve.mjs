// node research/oracle/gpu/serve.mjs, then open the printed address.
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'

const files = { '/': ['index.html', 'text/html'], '/data.bin.gz': ['data.bin.gz', 'application/octet-stream'] }

createServer(async (request, response) => {
  const file = files[request.url.split('?')[0]]
  if (!file) return response.writeHead(404).end()
  response.writeHead(200, { 'content-type': file[1] })
  response.end(await readFile(new URL(file[0], import.meta.url)))
}).listen(Number(process.env.PORT ?? 4173), '127.0.0.1', function () {
  console.log(`http://127.0.0.1:${this.address().port}/`)
})
