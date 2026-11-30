import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile, copyFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {webcrypto} from 'node:crypto';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));

async function decrypt(bundle, password) {
  const material = await webcrypto.subtle.importKey(
    'raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']
  );
  const key = await webcrypto.subtle.deriveKey({
    name:'PBKDF2', salt:Buffer.from(bundle.salt, 'base64'),
    iterations:bundle.iterations, hash:'SHA-256'
  }, material, {name:'AES-GCM', length:256}, false, ['decrypt']);
  const plaintext = await webcrypto.subtle.decrypt(
    {name:'AES-GCM', iv:Buffer.from(bundle.iv, 'base64')},
    key, Buffer.from(bundle.data, 'base64')
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}

async function listFiles(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(directory, {withFileTypes:true})) {
    const relative = prefix + entry.name;
    if (entry.isDirectory()) {
      files.push(...await listFiles(path.join(directory, entry.name), relative + '/'));
    } else files.push(relative);
  }
  return files.sort();
}

test('Build encrypts texts, photos and audio without publishing private sources', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'calendar-encryption-'));
  const password = 'temporary encryption test password';
  const privateText = 'Nur im entschlüsselten Test sichtbar 🖤';
  const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6N8AAAAASUVORK5CYII=', 'base64');
  const sound = Buffer.alloc(60);
  sound.write('RIFF', 0);
  sound.writeUInt32LE(52, 4);
  sound.write('WAVEfmt ', 8);
  sound.writeUInt32LE(16, 16);
  sound.writeUInt16LE(1, 20);
  sound.writeUInt16LE(1, 22);
  sound.writeUInt32LE(8000, 24);
  sound.writeUInt32LE(16000, 28);
  sound.writeUInt16LE(2, 32);
  sound.writeUInt16LE(16, 34);
  sound.write('data', 36);
  sound.writeUInt32LE(16, 40);
  sound.write('private-test', 44);
  function build() {
    const result = spawnSync(process.execPath, [path.join(projectRoot, 'scripts/build.mjs')], {
      cwd:directory,
      env:{...process.env, CALENDAR_PASSWORD:password},
      encoding:'utf8'
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  }
  try {
    await mkdir(path.join(directory, 'private-media'));
    await mkdir(path.join(directory, 'assets/decor'), {recursive:true});
    for (const file of ['index.html', 'style.css', 'app.js', 'assets/gothic-music-box.png', 'assets/decor/lantern-lit.png', 'assets/decor/lantern-unlit.png', 'assets/decor/jack.jpg', 'assets/decor/jack-and-sally.jpg']) {
      await copyFile(path.join(projectRoot, file), path.join(directory, file));
    }
    const input = JSON.parse(await readFile(path.join(projectRoot, 'content.example.json'), 'utf8'));
    input[0].text = privateText;
    input[1].photos.forEach(photo => { photo.src = 'personal-photo.png'; });
    input[5].photos[0].src = 'personal-photo.png';
    input[6].audio.src = 'personal-song.wav';
    input[3].audio.src = 'personal-voice.wav';
    await writeFile(path.join(directory, 'content.local.json'), JSON.stringify(input));
    await writeFile(path.join(directory, 'private-media/personal-photo.png'), photo);
    await writeFile(path.join(directory, 'private-media/personal-song.wav'), sound);
    await writeFile(path.join(directory, 'private-media/personal-voice.wav'), sound);
    build();
    const bundle = JSON.parse(await readFile(path.join(directory, 'dist/calendar.enc.json'), 'utf8'));
    assert.equal(bundle.iterations, 600000);
    assert.equal(Buffer.from(bundle.salt, 'base64').length, 16);
    assert.equal(Buffer.from(bundle.iv, 'base64').length, 12);
    const outputFiles = await listFiles(path.join(directory, 'dist'));
    assert.deepEqual(outputFiles, [
      '.nojekyll', 'app.js', 'assets/decor/jack-and-sally.jpg', 'assets/decor/jack.jpg',
      'assets/decor/lantern-lit.png', 'assets/decor/lantern-unlit.png', 'assets/gothic-music-box.png',
      'calendar.enc.json', 'index.html', 'style.css'
    ]);
    for (const file of ['index.html', 'dist/index.html', 'dist/calendar.enc.json']) {
      const output = await readFile(path.join(directory, file), 'utf8');
      for (const secret of [
        privateText, password, photo.toString('base64'), sound.toString('base64'),
        'personal-photo.png', 'personal-song.wav', 'personal-voice.wav'
      ]) assert.equal(output.includes(secret), false, file + ' contains private source data');
    }
    const html = await readFile(path.join(directory, 'dist/index.html'), 'utf8');
    const embedded = JSON.parse(html.match(/<script id="calendar-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
    assert.deepEqual(embedded, bundle);
    const decoded = await decrypt(bundle, password);
    assert.equal(decoded[0].text, privateText);
    assert.equal(decoded[1].photos.length, 3);
    for (const image of decoded[1].photos) assert.equal(image.src, 'data:image/png;base64,' + photo.toString('base64'));
    assert.equal(decoded[5].photos[0].src, decoded[1].photos[0].src);
    assert.equal(decoded[6].audio.src, 'data:audio/wav;base64,' + sound.toString('base64'));
    assert.equal(decoded[3].audio.src, decoded[6].audio.src);
    await assert.rejects(decrypt(bundle, 'wrong password'), {name:'OperationError'});
    const tampered = Buffer.from(bundle.data, 'base64');
    tampered[0] ^= 1;
    await assert.rejects(decrypt({...bundle, data:tampered.toString('base64')}, password), {name:'OperationError'});
    build();
    const nextBundle = JSON.parse(await readFile(path.join(directory, 'dist/calendar.enc.json'), 'utf8'));
    assert.notEqual(nextBundle.salt, bundle.salt);
    assert.notEqual(nextBundle.iv, bundle.iv);
    assert.notEqual(nextBundle.data, bundle.data);
  } finally {
    // Only remove the dedicated temporary directory created by this test.
    assert.equal(path.dirname(directory), path.resolve(tmpdir()));
    assert.ok(path.basename(directory).startsWith('calendar-encryption-'));
    await rm(directory, {recursive:true, force:true});
  }
});
