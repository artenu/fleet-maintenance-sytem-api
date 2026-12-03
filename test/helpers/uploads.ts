import type request from 'supertest';

/** Smallest content that passes the JPEG / PNG / PDF signature checks. */
export const JPEG_BYTES = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(64, 1),
  Buffer.from([0xff, 0xd9]),
]);
export const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 2),
]);
export const PDF_BYTES = Buffer.from('%PDF-1.7\n%test\n');

/** Uploads a staged file and returns its id. */
export async function uploadFile(
  http: ReturnType<typeof request>,
  authorization: string,
  category: string,
  file: { content?: Buffer; name?: string } = {},
): Promise<string> {
  const res = await http
    .post('/api/v1/attachments')
    .set({ Authorization: authorization })
    .field('category', category)
    .attach('file', file.content ?? JPEG_BYTES, file.name ?? 'foto.jpg')
    .expect(201);
  return res.body.data.id as string;
}
