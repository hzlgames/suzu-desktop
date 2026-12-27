'use strict'
const {crc32, deflateRawSync} = require('node:zlib')
const MiB = 1024 * 1024
const MAX_BYTES = 2048 * MiB
const MAX_FILE = 96 * MiB
const MAX_JSON = 8 * MiB
const MAX_ENTRIES = 48000
const LIMIT = '文件包过大，请分开导出。'
function check(ok, message) { if (!ok) throw Error(message) }

// ZIP32, UTF-8, one file at a time. Large binary textures are already
// compressed. Only the small directory records are retained until the end.
function zipWriter(handle) {
  const directory = []
  let offset = 0, total = 0
  async function write(bytes) {
    check(offset + bytes.length <= MAX_BYTES, LIMIT)
    await handle.writeFile(bytes)
    offset += bytes.length
  }
  async function add(file, data) {
    const name = Buffer.from(file)
    check(name.length <= 512 && data.length && data.length <= MAX_FILE && directory.length < MAX_ENTRIES &&
      (total += data.length) <= MAX_BYTES, LIMIT)
    const compress = /\.(?:json|txt|mtn)$/.test(file) && data.length <= MAX_JSON
    const body = compress ? deflateRawSync(data, {level: 3}) : data
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(0x800, 6)
    header.writeUInt16LE(compress ? 8 : 0, 8)
    header.writeUInt16LE(33, 12) // DOS 1980-01-01
    header.writeUInt32LE(crc32(data), 14)
    header.writeUInt32LE(body.length, 18)
    header.writeUInt32LE(data.length, 22)
    header.writeUInt16LE(name.length, 26)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50)
    record.writeUInt16LE(0x314, 4)
    header.copy(record, 6, 4)
    record.writeUInt32LE(0o100600 * 65536, 38)
    record.writeUInt32LE(offset, 42)
    directory.push(Buffer.concat([record, name]))
    await write(Buffer.concat([header, name]))
    await write(body)
  }
  async function finish() {
    const table = Buffer.concat(directory)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50)
    end.writeUInt16LE(directory.length, 8)
    end.writeUInt16LE(directory.length, 10)
    end.writeUInt32LE(table.length, 12)
    end.writeUInt32LE(offset, 16)
    await write(table)
    await write(end)
    return offset
  }
  return {add, finish}
}
module.exports={zipWriter}
