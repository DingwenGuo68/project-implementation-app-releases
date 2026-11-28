import React,{useState} from 'react';
import readExcelFile from 'read-excel-file/browser';
import {useApp} from './store.jsx';
import {DEVICE_IMPORT_FIELDS,previewDeviceImport,importDevices} from './project-config.mjs';
import {parseCSV} from './domain.mjs';
import {Modal,Field,Btn,Notice} from './ui.jsx';
import {Download,Plus} from 'lucide-react';
import {EditForm,newDefaults} from './forms.jsx';
import {downloadDeviceTemplate,mapDeviceImportHeaders,isDeviceTemplateInstructions} from './device-import-template.mjs';
import {parseDevicePaste} from './device-import-text.mjs';
import './device-import-preview.css';

const PREVIEW_PAGE_SIZE=20;
function ImportPreviewRows({rows,header}) {
  const [page,setPage]=useState(0);
  const start=page*PREVIEW_PAGE_SIZE;
  return <>
    <div className="device-import-preview-rows">
      {rows.slice(start,start+PREVIEW_PAGE_SIZE).map(row=>{
        const summary=<>
          <span className="device-import-preview-name"><b>{row.existing_identity||row.identity}</b><small>源表第 {row.source_row+header-1} 行 · {[row.kind,row.model].filter(Boolean).join(' / ')||'未填类型 / 型号'}</small></span>
          <span className="device-import-preview-operation">{row.operation}</span>
        </>;
        if(!row.changes.length)return <div key={row.source_row} className="device-import-preview-summary">{summary}<span className="muted">已有值一致</span></div>;
        const needsVersionReview=row.changes.some(change=>change.policy);
        return <details key={row.source_row} className="device-import-diff" open={needsVersionReview||undefined}>
          <summary className="device-import-preview-summary">{summary}<span className="device-import-diff-label">查看字段差异（{row.changes.length} 项）</span></summary>
          <table aria-label={`${row.existing_identity||row.identity} 的字段差异`}>
            <thead><tr><th scope="col">字段</th><th scope="col">原值</th><th scope="col">导入值</th></tr></thead>
            <tbody>{row.changes.map(change=><tr key={change.key}>
              <td>{change.label}{change.policy&&<small className={change.policy==='upgrade-protected'?'protected':'correction'}>{change.policy==='upgrade-protected'?'受升级记录保护':'需确认更正'}</small>}</td>
              <td>{change.before.trim()?change.before:<span className="muted">空白</span>}</td><td>{change.after}</td>
            </tr>)}</tbody>
          </table>
        </details>;
      })}
    </div>
    {rows.length>PREVIEW_PAGE_SIZE&&<div className="device-pagination">
      <span>显示 {start+1}–{Math.min(start+PREVIEW_PAGE_SIZE,rows.length)} / {rows.length} 台</span>
      <Btn small disabled={!page} onClick={()=>setPage(page-1)}>上一页</Btn>
      <Btn small disabled={start+PREVIEW_PAGE_SIZE>=rows.length} onClick={()=>setPage(page+1)}>下一页</Btn>
    </div>}
  </>;
}
export function DeviceImport({onClose}) {
  const {data,commit,role}=useApp();
  const [sheets,setSheets]=useState([]),[index,setIndex]=useState(0),[header,setHeader]=useState(1),[mapping,setMapping]=useState({}),[preview,setPreview]=useState(null),[updates,setUpdates]=useState(false),[text,setText]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[manual,setManual]=useState(false),[downloaded,setDownloaded]=useState(false);
  const [factoryCorrection,setFactoryCorrection]=useState(false),[previewRevision,setPreviewRevision]=useState(0);
  const raw=sheets[index]?.data||[],rows=raw.slice(header-1);
  const instructionSheet = isDeviceTemplateInstructions(raw);
  const identityMapped = ['vehicle_no', 'equipment_no', 'sn'].some(key => mapping[key] != null && mapping[key] !== '');
  const standardTemplate = DEVICE_IMPORT_FIELDS.every(([key, label], column) =>
    String(rows[0]?.[column] ?? '').trim() === label && mapping[key] === String(column)
  );
  const mappedCount = DEVICE_IMPORT_FIELDS.filter(([key]) => mapping[key] != null && mapping[key] !== '').length;
  const additions=preview?.filter(row=>row.operation==='新增').length||0;
  const updatesCount=preview?.filter(row=>row.operation==='更新').length||0;
  const factoryCorrections=preview?.filter(row=>row.changes.some(c=>c.policy==='factory-correction')).length||0;
  const protectedRows=preview?.filter(row=>row.changes.some(c=>c.policy==='upgrade-protected')).length||0;
  const writeCount=additions+updatesCount;
  const confirmationHint=!preview ? ''
    : protectedRows ? '有受保护版本，请调整清单后重新预览。'
    : !writeCount ? '无变化，无需导入。'
    : updatesCount&&!updates ? '请先勾选「允许更新已匹配的设备」。'
    : factoryCorrections&&!factoryCorrection ? '请再单独确认出厂嵌入式版本更正。'
    : '';

  function invalidatePreview() {
    setPreview(null);
    setUpdates(false);
    setFactoryCorrection(false);
    setError('');
  }

  function changeSheet(event) {
    const nextIndex = Number(event.target.value);
    setIndex(nextIndex);
    setHeader(1);
    setMapping(mapDeviceImportHeaders(sheets[nextIndex].data));
    invalidatePreview();
  }

  function changeHeader(event) {
    const rowNumber = Math.max(1, Number(event.target.value) || 1);
    setHeader(rowNumber);
    setMapping(mapDeviceImportHeaders(raw.slice(rowNumber - 1)));
    invalidatePreview();
  }

  const loaded=(next)=>{setSheets(next);setIndex(0);setHeader(1);setMapping(mapDeviceImportHeaders(next[0]?.data||[]));invalidatePreview();};
  async function readFile(event) {
    const file = event.target.files[0];
    if (!file) return;
    setSheets([]);
    setMapping({});
    invalidatePreview();
    setBusy(true);
    try {
      if (file.size > 20 * 1024 * 1024) throw Error('原型单次清单上限20MB，请拆分文件');
      const next = /\.csv$/i.test(file.name)
        ? [{ sheet: file.name, data: parseCSV(await file.text()) }]
        : await readExcelFile(file, { trim: false, parseNumber: value => value });
      loaded(next);
    } catch (error) {
      setError(`读取失败：${error.message}`);
    } finally {
      setBusy(false);
    }
  }
  function checkPreview() {
    invalidatePreview();
    try {
      setPreview(previewDeviceImport(data, rows, mapping));
      setPreviewRevision(value=>value+1);
    } catch (error) {
      setError(error.message);
    }
  }

  function confirmImport() {
    try {
      commit(d => importDevices(d, rows, mapping, {allowUpdates:updates,allowFactoryCorrection:factoryCorrection,expectedPreview:preview}), `导入设备清单：新增 ${additions} 台，更新 ${updatesCount} 台`);
      onClose();
    } catch (error) {
      if(error.code==='DEVICE_IMPORT_PREVIEW_CHANGED')invalidatePreview();
      setError(error.message);
    }
  }
  if(manual) return <EditForm table="devices" row={{...newDefaults.devices}} title="手动添加单台设备" onClose={onClose} onBack={()=>setManual(false)}/>;
  return <Modal title="导入本项目设备清单" subtitle="上传或粘贴清单，核对新增和更新后确认导入。" onClose={onClose} wide>
    <div className="form-body">
      <Field label="设备清单文件（XLSX / CSV）" hint="可上传已有清单，或下载模板填写“设备清单”页。每台设备至少填写车号、设备编号或 SN 中的一项。">
        <input type="file" accept=".xlsx,.csv" disabled={busy} onChange={readFile} />
      </Field>
      <div className="catalog-toolbar">
        <Btn type="button" disabled={busy} onClick={() => {
          try {
            downloadDeviceTemplate();
            setDownloaded(true);
            setError('');
          } catch (error) {
            setError(`模板下载未能发起：${error.message}`);
          }
        }}>
          <Download size={16} aria-hidden="true" />
          下载 Excel 模板
        </Btn>
        <Btn type="button" disabled={busy} onClick={() => setManual(true)}>
          <Plus size={16} aria-hidden="true" />
          手动添加单台设备
        </Btn>
      </div>
      {downloaded && <Notice tone="teal">已发起模板下载。填写“设备清单”页后上传。</Notice>}
      <details className="device-more-filters">
        <summary>粘贴 Excel 单元格或 CSV 文本</summary>
        <Field label="粘贴清单（含表头）" hint="支持从 Excel 复制的单元格或 CSV 内容。">
          <textarea rows={3} disabled={busy} value={text} placeholder="设备编号,设备类型,设备型号,SN序列号" onChange={event => {
            setText(event.target.value);
            setSheets([]);
            setMapping({});
            invalidatePreview();
          }} />
        </Field>
        <Btn type="button" disabled={!text.trim() || busy} onClick={() => {
          try {
            loaded([{ sheet: '粘贴的设备清单', data: parseDevicePaste(text) }]);
          } catch (error) {
            setError(error.message);
          }
        }}>读取粘贴内容</Btn>
      </details>
      {busy&&<p role="status">正在本机解析清单…</p>}
      {sheets.length > 0 && (
        <>
          <div className={`notice ${identityMapped && !instructionSheet ? 'teal' : 'amber'}`} role="status">
            <b>{sheets[index].sheet} · 表头第 {header} 行</b>
            <div>
              {instructionSheet ? '当前是填写说明页，请展开下方设置，选择设备清单工作表。'
                : !identityMapped ? '尚未匹配车号、设备编号或 SN，请展开下方设置调整。'
                : standardTemplate ? '标准模板字段已匹配，可直接检查并预览。'
                : `已匹配 ${mappedCount} 个字段，可检查并预览，或展开下方设置核对。`}
            </div>
          </div>
          <details className="device-more-filters">
            <summary>调整工作表、表头与字段映射</summary>
            <div className="form-grid import-heading">
              <Field label="工作表">
                <select aria-label="工作表" value={index} onChange={changeSheet}>
                  {sheets.map((sheet, position) => <option key={position} value={position}>{sheet.sheet}</option>)}
                </select>
              </Field>
              <Field label="表头所在行">
                <input type="number" min="1" max={raw.length} value={header} onChange={changeHeader} />
              </Field>
            </div>
            <div className="form-grid">
              {DEVICE_IMPORT_FIELDS.map(([key, label]) => (
                <Field key={key} label={label}>
                  <select aria-label={label} value={mapping[key] ?? ''} onChange={event => {
                    setMapping({ ...mapping, [key]: event.target.value });
                    invalidatePreview();
                  }}>
                    <option value="">不导入此字段</option>
                    {(rows[0] || []).map((heading, column) => (
                      <option key={column} value={column}>{column + 1}. {String(heading || '空表头')}</option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
            <p className="section-footnote">若车号需要前导零，请在源清单中保存为文本。空白字段保留已有值。导入只更新硬件台账。</p>
          </details>
        </>
      )}
      {preview&&<section aria-label="设备清单导入预览">
        <h3>待确认：新增 {additions} 台，更新 {updatesCount} 台，无变化 {preview.length-writeCount} 台</h3>
        {protectedRows>0&&<Notice tone="red">{protectedRows} 台设备的运行或嵌入式版本受升级记录保护。请调整清单或取消对应字段的导入映射，再重新预览；当前批次不会写入。</Notice>}
        {!writeCount&&<Notice tone="teal">清单与台账一致，无需导入。</Notice>}
        <p className="section-footnote">只显示将写入的值和需要核对的变更。清单中的空白保留台账原值。</p>
        <ImportPreviewRows key={previewRevision} rows={preview} header={header}/>
        {updatesCount>0&&<label className="inline-check"><input type="checkbox" checked={updates} disabled={protectedRows>0} onChange={e=>{setUpdates(e.target.checked);if(!e.target.checked)setFactoryCorrection(false);}}/>允许更新已匹配的设备（保留设备 ID 及执行记录）</label>}
        {factoryCorrections>0&&<div className="notice amber">
          <b>出厂嵌入式版本更正</b>
          <p>此批次将替换 {factoryCorrections} 台设备已登记的出厂嵌入式版本。请先核对上方原值和导入值；首次补填空白不需此确认。</p>
          <label className="inline-check"><input type="checkbox" checked={factoryCorrection} disabled={!updates||protectedRows>0} onChange={e=>setFactoryCorrection(e.target.checked)}/>确认更正已有出厂嵌入式版本（{factoryCorrections} 台）</label>
        </div>}
      </section>}
      {error&&<Notice tone="red">{error}</Notice>}
    </div>
    <footer>
      {role==='项目经理'&&confirmationHint&&<span className="device-import-confirm-hint" role="status">{confirmationHint}</span>}
      <Btn onClick={onClose}>取消</Btn>
      <Btn disabled={!identityMapped || instructionSheet || busy} onClick={checkPreview}>检查并预览</Btn>
      <Btn primary disabled={!preview || Boolean(confirmationHint) || busy || role !== '项目经理'} onClick={confirmImport}>
        确认导入
      </Btn>
    </footer>
  </Modal>;
}
