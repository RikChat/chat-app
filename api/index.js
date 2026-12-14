const fs = require("fs")
const path = require("path")

// Filesystem Vercel hanya /tmp yang bisa ditulis; data chat di ./dist
// relatif terhadap cwd ini, lalu disinkronkan ke Blob privat.
const workdir = "/tmp/chat-app-work"
fs.mkdirSync(path.join(workdir, "dist"), { recursive: true })
process.chdir(workdir)

module.exports = require("../dist/bundle/backend/server").default
