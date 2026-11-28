import test from 'node:test';
import assert from 'node:assert/strict';
import { repairDocumentLink } from '../src/document-link.mjs';
import { migrateProject } from '../src/project-config.mjs';

test('an address pasted into the name becomes the shared link', () => {
  const row = { kind: '文件夹', name: ' https://docs.hikvision.com/#/folder/fldDemo0001 ', link: '' };
  assert.equal(repairDocumentLink(row), true);
  assert.deepEqual([row.name, row.link], ['共享文件夹', 'https://docs.hikvision.com/#/folder/fldDemo0001']);
  const file = { kind: '文件', name: 'https://docs.hikvision.com/#/file/filDemo0001' };
  repairDocumentLink(file);
  assert.equal(file.name, '共享文件');
});

test('rows with a link or a plain name are left alone', () => {
  const linked = { name: 'https://a.example/x', link: 'https://b.example/y' };
  const plain = { name: '网络配置交付清单', link: '' };
  assert.equal(repairDocumentLink(linked), false);
  assert.equal(repairDocumentLink(plain), false);
  assert.equal(linked.name, 'https://a.example/x');
});

test('saved projects are repaired when loaded', () => {
  const d = migrateProject({ modules: [], documents: [{ kind: '文件夹', name: 'https://docs.hikvision.com/#/folder/fldDemo0002' }] });
  assert.equal(d.documents[0].link, 'https://docs.hikvision.com/#/folder/fldDemo0002');
});
