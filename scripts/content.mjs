import {readFile, realpath} from 'node:fs/promises';
import path from 'node:path';

/**
 * @typedef {{src: string, alt: string, caption: string}} PhotoContent
 * @typedef {{src: string, title: string}} AudioContent
 * @typedef {{headline: string, details: string[], note: string}} VoucherContent
 * @typedef {{question: string, answers: string[], correctAnswer: number, explanation: string}} QuizQuestion
 * @typedef {Object} CalendarDoor
 * @property {number} day
 * @property {string} [type]
 * @property {string} title
 * @property {string} text
 * @property {string} [greeting]
 * @property {string} [signature]
 * @property {AudioContent} [audio]
 * @property {PhotoContent} [image]
 * @property {PhotoContent[]} [photos]
 * @property {VoucherContent} [voucher]
 * @property {QuizQuestion[]} [questions]
 * @property {string} [completionText]
 */

const types = new Set(['text', 'letter', 'photo', 'voucher', 'quiz', 'gallery', 'audio']);
/**
 * @param {unknown} value
 * @param {string} label
 * @returns {asserts value is string}
 */
function requireText(value, label) {
  if (typeof value !== 'string') throw new Error(label + ' muss ein Text sein.');
}
/**
 * @param {string} source
 * @param {string} mediaRoot
 */
async function readPrivateMedia(source, mediaRoot) {
  const root = await realpath(mediaRoot);
  const file = await realpath(path.resolve(mediaRoot, source));
  const relative = path.relative(root, file);
  if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) {
    throw new Error('Mediendateien müssen im Ordner private-media liegen.');
  }
  const bytes = await readFile(file);
  return bytes;
}
/**
 * @param {AudioContent | undefined} audio
 * @param {string} mediaRoot
 * @returns {Promise<AudioContent>}
 */
async function prepareAudio(audio, mediaRoot) {
  if (!audio || typeof audio !== 'object') throw new Error('Audio benötigt src und title.');
  requireText(audio.src, 'Audio src');
  requireText(audio.title, 'Audio title');
  if (!audio.src) return {src:'', title:audio.title};
  const bytes = await readPrivateMedia(audio.src, mediaRoot);
  let mime;
  const extension = path.extname(audio.src).toLowerCase();
  if (extension === '.mp3' && (bytes.toString('ascii',0,3) === 'ID3' || (bytes[0] === 255 && (bytes[1] & 224) === 224))) mime = 'audio/mpeg';
  else if (extension === '.wav' && bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WAVE') mime = 'audio/wav';
  else if (extension === '.ogg' && bytes.toString('ascii',0,4) === 'OggS') mime = 'audio/ogg';
  else if (extension === '.m4a' && bytes.toString('ascii',4,8) === 'ftyp') mime = 'audio/mp4';
  if (!mime) throw new Error('Unterstützte Audioformate sind MP3, WAV, OGG und M4A. Dateiendung und Dateiinhalt müssen zusammenpassen.');
  return {src:'data:' + mime + ';base64,' + bytes.toString('base64'), title:audio.title};
}

/**
 * @param {PhotoContent | undefined} photo
 * @param {string} imageRoot
 * @returns {Promise<PhotoContent>}
 */
async function preparePhoto(photo, imageRoot) {
  if (!photo || typeof photo !== 'object') throw new Error('Für jedes Foto wird ein Objekt mit src, alt und caption benötigt.');
  requireText(photo.src, 'Foto src');
  requireText(photo.alt, 'Foto alt');
  requireText(photo.caption, 'Foto caption');
  if (!photo.src) return {src:'', alt:photo.alt, caption:photo.caption};
  const bytes = await readPrivateMedia(photo.src, imageRoot);
  let mime;
  if (bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) mime = 'image/png';
  else if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) mime = 'image/jpeg';
  else if (['GIF87a','GIF89a'].includes(bytes.toString('ascii',0,6))) mime = 'image/gif';
  else if (bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP') mime = 'image/webp';
  if (!mime) throw new Error('Unterstützte Bildformate sind JPG, PNG, GIF und WebP.');
  return {src:'data:' + mime + ';base64,' + bytes.toString('base64'), alt:photo.alt, caption:photo.caption};
}
/**
 * @param {CalendarDoor[]} content
 * @param {string} [imageRoot]
 * @returns {Promise<CalendarDoor[]>}
 */
export async function prepareContent(content, imageRoot = path.resolve('private-media')) {
  if (!Array.isArray(content) || content.length !== 24 ||
      new Set(content.map(item => item?.day)).size !== 24) {
    throw new Error('Es werden genau 24 unterschiedliche Türchen benötigt.');
  }
  /** @type {CalendarDoor[]} */
  const result = [];
  for (const item of content) {
    if (!item || !Number.isInteger(item.day) || item.day < 1 || item.day > 24) throw new Error('Türchennummern müssen zwischen 1 und 24 liegen.');
    const type = item.type || 'text';
    if (!types.has(type)) throw new Error('Unbekannter Inhaltstyp in Türchen ' + item.day);
    requireText(item.title, 'Türchen ' + item.day + ' title');
    requireText(item.text, 'Türchen ' + item.day + ' text');
    /** @type {CalendarDoor} */
    const door = {day:item.day, type, title:item.title, text:item.text};
    if (type === 'letter') {
      requireText(item.greeting, 'greeting');
      requireText(item.signature, 'signature');
      door.greeting = item.greeting;
      door.signature = item.signature;
    }
    if (type === 'audio') door.audio = await prepareAudio(item.audio, imageRoot);
    if (type === 'photo') {
      if (item.photos !== undefined) {
        if (!Array.isArray(item.photos) || item.photos.length === 0) throw new Error('Die Fotoansicht benötigt mindestens ein Bild.');
        door.photos = [];
        for (const photo of item.photos) door.photos.push(await preparePhoto(photo, imageRoot));
      } else {
        door.image = await preparePhoto(item.image, imageRoot);
      }
    }
    if (type === 'gallery') {
      if (!Array.isArray(item.photos) || item.photos.length !== 5) throw new Error('Die Galerie benötigt genau fünf Fotos.');
      door.photos = [];
      for (const photo of item.photos) door.photos.push(await preparePhoto(photo, imageRoot));
    }
    if (type === 'voucher') {
      if (!item.voucher || !Array.isArray(item.voucher.details)) throw new Error('Dem Gutschein fehlen seine Details.');
      requireText(item.voucher.headline, 'Gutschein headline');
      requireText(item.voucher.note, 'Gutschein note');
      item.voucher.details.forEach(detail => requireText(detail, 'Gutscheindetail'));
      door.voucher = {headline:item.voucher.headline, details:item.voucher.details, note:item.voucher.note};
    }
    if (type === 'quiz') {
      if (!Array.isArray(item.questions) || item.questions.length !== 3) throw new Error('Das Quiz benötigt genau drei Fragen.');
      requireText(item.completionText, 'completionText');
      door.questions = item.questions.map(question => {
        if (!question || !Array.isArray(question.answers) || question.answers.length < 2) throw new Error('Jede Quizfrage benötigt mindestens zwei Antworten.');
        requireText(question.question, 'Quizfrage');
        requireText(question.explanation, 'Quizauflösung');
        question.answers.forEach(answer => requireText(answer, 'Quizantwort'));
        if (!Number.isInteger(question.correctAnswer) || question.correctAnswer < 0 || question.correctAnswer >= question.answers.length) throw new Error('correctAnswer muss auf eine vorhandene Antwort zeigen, beginnend bei 0.');
        return {question:question.question, answers:question.answers, correctAnswer:question.correctAnswer, explanation:question.explanation};
      });
      door.completionText = item.completionText;
    }
    result.push(door);
  }
  return result;
}
