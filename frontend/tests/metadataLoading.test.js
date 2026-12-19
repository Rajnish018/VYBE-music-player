import { expect, it, vi } from 'vitest';
import { readEmbeddedMetadata } from '../src/utils/metadata';

const parser = vi.hoisted(() => ({
  parseBlob: vi.fn(),
  selectCover: vi.fn(),
}));
vi.mock('music-metadata', () => parser);

it('loads embedded tags on demand for an uploaded audio file', async () => {
  parser.parseBlob.mockResolvedValue({ common: { title: 'A Song', artist: 'An Artist', album: 'An Album' }, format: { duration: 125 } });
  const file = new File(['audio'], 'sample.mp3', { type: 'audio/mpeg' });
  const metadata = await readEmbeddedMetadata(file);
  expect(parser.parseBlob).toHaveBeenCalledWith(file, { duration: true, skipCovers: false });
  expect(metadata).toMatchObject({ title: 'A Song', artist: 'An Artist', album: 'An Album', duration: '2:05' });
});
