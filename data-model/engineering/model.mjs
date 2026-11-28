import fs from 'node:fs/promises';
export const VERSION='0.6.0';
export const METRICS_VERSION='project.metrics.v2';
export function prepare(old){
 const s={schema_version:VERSION,status:'local_candidate_cloud_pending',tables:structuredClone(old.tables),mapping:[],version_policy:'本版独立发布；旧文件只作参考；不得用旧验收脚本写入本版。'};
 const tm=new Map(s.tables.map(t=>[t.key,t]));
 const mappings=new Map();
 for(const t of s.tables){t.table='tV060_'+t.key;delete t.rules;for(const f of t.fields){
   mappings.set(t.key+'.'+f.key,{source_table:t.key,source_field:f.key,source_label:f.label,disposition:'保留',targets:[t.key+'.'+f.key],reason:'保留业务含义'});
   f.required=false;delete f.required_when;delete f.editable_when;delete f.option_set;
   f.edit_policy=f.system?'system':'user';f.note='';delete f.derived;
 }}
 const table=k=>{if(!tm.has(k))throw Error(k);return tm.get(k);};
 const field=(t,k)=>{const f=table(t).fields.find(f=>f.key===k);if(!f)throw Error(`${t}.${k}`);return f;};
 const edit=(t,k,p)=>Object.assign(field(t,k),p);
 const rename=(t,k,n,label)=>{const f=field(t,k);f.key=n;f.label=label;const m=mappings.get(t+'.'+k);m.targets=[t+'.'+n];m.disposition='统一名称';return f;};
 const remove=(t,k,target,reason,disposition='合并')=>{const f=field(t,k);table(t).fields=table(t).fields.filter(x=>x!==f);const m=mappings.get(t+'.'+k);m.targets=target?[target]:[];m.disposition=disposition;m.reason=reason;};
 const archive=(t,k,reason)=>remove(t,k,'report_history.source_values',reason,'历史追溯');
 const add=(t,key,label,type='text',opts=null,policy='user',note='')=>table(t).fields.push({key,label,type,options:opts,required:false,system:policy==='system',edit_policy:policy,note,sources:[]});
 const opts=(t,k,options)=>edit(t,k,{options});
 const req=(t,...keys)=>keys.forEach(k=>edit(t,k,{required:true}));
 const note=(t,k,n)=>edit(t,k,{note:n});
 const derived=(t,k,n)=>edit(t,k,{edit_policy:'derived',system:true,note:n});
 // Provenance belongs to the import ledger, not a repeated daily-entry field.
 for(const t of s.tables){for(const k of ['source_sheet','source_row','source_record_id','source_ref'])if(t.fields.some(f=>f.key===k))archive(t.key,k,'导入时写入25的来源文件/表/位置及原字段值；日常新建不要求来源');
   for(const f of t.fields)if(/_id$/.test(f.key)&&!['updated_by',t.id_key].includes(f.key))f.note='App通过对象选择器维护引用；Excel保存稳定ID，名称只供显示';
 }
 remove('project','threshold','project.p1_days','按P1/P2/P3分别保存阈值；旧统一值只有在分级值为空时作为初始化建议');
 rename('project','active_baseline_id','comparison_baseline_id','对比基线ID');
 add('project','current_plan_version','当前计划版本','text',null,'system');
 add('project','calendar_version','工作日历版本','integer',null,'system');
 derived('project','pm_name','由PM成员ID查找姓名；每项目一个PM');
 opts('project','progress_method',['按动作数与日期对比','层级等权','层级权重']);
 opts('project','calendar',['周一至周五','周一至周六','周一至周日']);
 note('project','timezone','PM初始化时选择IANA时区；不能用设备本地时区代替');
 req('project','name','timezone','calendar','p1_days','p2_days','p3_days','progress_method');
 rename('members','account','platform_uid','平台登录账号（自动识别）');
 edit('members','platform_uid',{edit_policy:'system',system:true});
 rename('members','contact','other_contact','其他联系方式（选填）');
 note('members','other_contact','仅填写邮箱和电话之外的渠道；旧原文无法可靠拆分时保留在此，避免猜测');
 rename('members','position','position','公司职务（选填）');
 note('members','position','客户或承包商的组织职务；不参与项目角色权限，默认表单折叠');
 for(const [k,l]of [['identity_provider','账号平台'],['platform_account_id','平台用户ID（自动识别）'],['identity_bound_at','账号绑定时间']])add('members',k,l,k==='identity_bound_at'?'datetime':'text',null,'system');
 opts('members','role',['项目经理','技术实施','项目总监','客户联系人','供应商联系人','其他联系人']);
 req('members','name','role');
 note('members','department','可使用userinfo部门建议；不自动覆盖PM已确认的项目联系人资料');
 opts('scopes','kind',['设备范围','业务范围','实施批次']);
 rename('scopes','region','work_area','适用作业范围（选填）');
 rename('scopes','batch','batch_name','实施批次名称');
 add('scopes','device_kind','设备类型');add('scopes','device_model','设备型号');
 req('scopes','name','kind');
 note('scopes','planned_quantity','仅设备范围维护；业务范围/实施批次不把不同单位数量相加');
 note('scopes','navigation','仅机器人设备范围适用；如SLAM、地面码；不是所有设备的必填项');
 note('scopes','batch_name','项目施工或交付组织范围，不是物流到货批次号');
 note('scopes','work_area','业务适用范围说明；不意味着其中AGV固定属于该区域');
 rename('devices','region','installed_location','固定安装位置（选填）');
 rename('devices','batch','implementation_batch','实施批次（选填）');
 archive('devices','source_sequence','原表序号用于追溯，不作设备身份；用车号/设备编号/SN与设备ID区分');
 add('devices','mobility','移动或固定','text',['移动设备','固定设备']);
 add('devices','delivery_id','来源到货ID','text',null,'select');
 req('devices','kind','nameplate','mobility');
 note('devices','installed_location','仅固定设备；AGV不默认分配区域，临时作业范围在范围/动作关联中表达');
 note('devices','arrival_date','按设备确认的到货日期；有关联批次时默认取批次日期，冲突需说明，不静默覆盖');
 // Main plan: retain original ten nodes and 39 reusable minor rows; original construction detail is a task.
 remove('tasks','record_kind','tasks.node_type','合并为大节点/小节点/实施动作，一个层级树');
 derived('tasks','wbs','按父子层级及显示顺序生成，WBS不是稳定主键');
 derived('tasks','plan_level','由父级链计算');derived('tasks','parent_name','由上级任务ID显示');derived('tasks','owner_name','由负责人ID显示');
 for(const k of ['source_main_no','source_main_name','original_wbs','original_name','source_detail','construction_f02','construction_f05','construction_f06','construction_f07','construction_f09','construction_f10','construction_f11','construction_source_id'])archive('tasks',k,'旧计划/施工来源信息进入25追溯；当前层级、数量和日期由当前字段维护');
 remove('tasks','construction_f03','tasks.name','工序名称归入任务名称；与任务名称冲突时保留原值到25待核对');
 rename('tasks','construction_f04','detail','动作具体内容');
 rename('tasks','construction_f08','max_staff','最大投入人数');
 remove('tasks','construction_notes','tasks.notes','补充说明合并备注，按原字段名保留段落');
 rename('tasks','construction_kind','work_type','施工类别（选填）');
 derived('tasks','calendar_days','由当前计划起止日期计算，包含首末日期');derived('tasks','working_days','按项目日历计算');
 archive('tasks','deviation_days','历史偏差是旧口径值；当前App分别计算当前计划/基线与实际差异');
 add('tasks','major_no','十大节点序号','integer',null,'system');
 add('tasks','display_order','同级显示顺序','integer',null,'system');
 add('tasks','quantity_precision','数量小数位数','integer');
 opts('tasks','node_type',['大节点','小节点','实施动作']);opts('tasks','measure',['完成确认','数量']);
 opts('tasks','status',['未开始','进行中','已完成','已取消']);
 opts('tasks','quantity_source',['手工数量','逐项用例']);opts('tasks','test_count_basis',['人员确认']);
 note('tasks','test_count_basis','首版仅人员确认；测试执行结果与完成确认分开。其他自动口径不在本版实现范围');
 req('tasks','name','node_type','status','applicability');
 edit('tasks','planned_finish',{required_when:{all:[{eq:['applicability','适用']},{not_in:['status',['已取消']]}]}});
 for(const k of ['planned_quantity','unit','quantity_source','quantity_precision'])edit('tasks',k,{required_when:{all:[{eq:['measure','数量']},{eq:['applicability','适用']},{not_in:['status',['已取消']]}]}});
 note('tasks','planned_quantity','有效数量叶子任务必须>0；逐项用例模式等于有效用例数。超目标不截成100%');
 note('tasks','actual_finish','人员确认完成时必填；数量任务还须核对有效完成量；实际延期允许如实填写');
 // One event row, one date, one quantity. Source-specific historical columns are archived.
 remove('quantities','execution_business_date','quantities.business_date','记录类别决定计划日期或实际业务日期，同一行只用一个日期');
 rename('quantities','business_date','business_date','业务日期');
 remove('quantities','delta','quantities.quantity','统一数量列；日计划为计划量，数量确认正数，更正为负数');
 rename('quantities','quantity','quantity','数量');
 for(const k of ['construction_name','construction_daily_record_kind','date','raw_period','raw_row_label','raw_value','normalized_value','time_status','construction_daily_notes','source_ref','construction_id'])if(table('quantities').fields.some(f=>f.key===k))archive('quantities',k,'历史施工刻度先核对日期/任务/数值；不得直接混入当前实际完成量');
 for(const k of ['first_completion','counting_source'])remove('quantities',k,k==='counting_source'?'tasks.quantity_source':'tests.completion_state','从任务模式/有效确认记录计算，不单独填写','计算派生');
 opts('quantities','record_kind',['日计划','实际执行']);
 derived('quantities','task_name','由任务ID显示');derived('quantities','performer_name','由执行者ID显示；代录时执行者与操作者可以不同');
 opts('quantities','test_result',['通过','失败','受阻','未判定']);
 req('quantities','record_kind','task_id','business_date');
 edit('quantities','quantity',{required_when:{any:[{eq:['record_kind','日计划']},{in:['execution_kind',['数量确认','数量更正']]}]}});
 edit('quantities','execution_kind',{required_when:{eq:['record_kind','实际执行']}});
 edit('quantities','performed_by',{required_when:{eq:['record_kind','实际执行']}});
 edit('quantities','task_id',{edit_policy:'select'});edit('quantities','performed_by',{edit_policy:'select'});
 // Title is a short optional summary, description is the original required content.
 edit('issues','title',{label:'问题标题（选填）'});edit('issues','issue_type',{label:'问题分类'});edit('issues','severity',{label:'严重程度'});
 derived('issues','sequence','显示序号；不是问题唯一ID');
 opts('issues','severity',['P1','P2','P3']);opts('issues','status',['待处理','处理中','已解决','已关闭','已作废']);
 req('issues','description','severity','status','occurred_at','issue_type');
 edit('issues','registered_at',{system:true,edit_policy:'system'});derived('issues','reporter_name','当前填报账号对应成员；实际提出人另选');
 derived('issues','resolution_workdays','按发生时间至解决时间的项目工作日计算；发生工作日算第1日');
 note('issues','proposer_name','提出人可为外部联系人；可选成员或录入姓名，至少一种。负责人暂未分配允许登记');
 opts('links','relation',['前置','阻隔','影响','关联']);opts('links','status',['有效','已解除','已作废']);
 archive('links','lead_workdays','迁移时需确认依赖方向后转为有符号间隔；不得机械反转');
 opts('links','source_type',s.tables.filter(t=>!['journal','baselines','report_history'].includes(t.key)).map(t=>t.key));
 opts('links','target_type',s.tables.filter(t=>!['journal','baselines','report_history'].includes(t.key)).map(t=>t.key));
 req('links','relation','source_type','source_id','target_type','target_id','status');
 edit('links','source_id',{edit_policy:'select'});edit('links','target_id',{edit_policy:'select'});
 derived('links','source_name','由对象类型和ID显示');derived('links','target_name','由对象类型和ID显示');
 opts('links','dependency_type',['FS']);note('links','dependency_type','首版只支持完成后开始FS；间隔按工作日。其他关系先作普通关联，不伪装自动排程');
 opts('links','constraint',['提示','硬约束']);
 req('milestones','name','planned_date','status');derived('milestones','owner_name','由负责人ID显示');
 opts('milestones','status',['未达成','已达成','已取消']);
 // Contract/supplement are two profiles of the same material item, not two sets of names/quantities.
 const ren=(t,list)=>list.forEach(([k,n,l])=>rename(t,k,n,l));
 ren('materials',[['material_items_f01','sequence','序号'],['material_items_f02','kind','类型'],['material_items_f03','module','模块'],['material_items_f04','material_code','物料代码'],['material_items_f05','model','物料型号'],['material_items_f06','unit','单位'],['material_items_f07','ordered_quantity','实际下单数量'],['material_items_f08','contract_quantity','合同数量'],['supplement_f04','status','补充物料进度'],['supplement_f05','contact_name','对接人'],['supplement_f06','expected_departure','预计出发日期'],['supplement_f07','carrier','携带人'],['supplement_f02','name','物料名称']]);
 rename('materials','supplement_f03','supplement_quantity','补充需求数量');opts('materials','record_kind',['合同物料','补充物料']);
 req('materials','record_kind','name','unit');
 for(const k of ['unpacked_at','unpack_status','unpacker_name'])remove('deliveries',k,'tasks.task_id','开箱属于第7节点实施动作；11到货页经08关联查看05/06结果，迁移旧值必须转为动作并核对','动作关联');
 remove('deliveries','material_item_id','deliveries.material_id','统一引用10物料主记录，不再双ID');
 remove('deliveries','material_item_name','deliveries.name','统一物料名称，由10物料主记录显示');
 for(const k of ['name','material_code','unit'])derived('deliveries',k,'由物料主记录显示，不重复手填');
 req('deliveries','material_id','batch','planned_quantity','planned_date');
 edit('deliveries','material_id',{edit_policy:'select'});note('deliveries','usable_quantity','0≤可用≤实收，表示可投入的确认数量；不能替代单机开箱/测试明细');
 // Each system row describes one endpoint. Different NICs and VIPs stay different rows.
 ren('systems',[['services_f02','ip','IP地址'],['services_f03','account','访问账号（选填）'],['services_f04','secret','访问密码（受限）'],['services_f05','url','访问网址'],['network_f04','subnet','掩码'],['network_f05','gateway','网关GW'],['network_f06','vlan','VLAN']]);
 remove('systems','network_f03','systems.ip','同一端点仅一个IP；不同网卡/VIP拆成不同端点行，冲突值先待核对');
 remove('systems','network_f02','systems.service_name','统一服务或设备名称，冲突值保留追溯');
 archive('systems','network_f01','历史序号用于来源定位');
 remove('systems','unused_ip','systems.ip','空闲地址以配置类别=空闲IP保存，同一地址列');
 remove('systems','project_number','project.number','项目编号只在01维护，配置页显示项目上下文');
 add('systems','endpoint_name','网卡或访问端点');add('systems','instance_key','所属实例名称');add('systems','preset_key','推荐项来源键','text',null,'system');add('systems','port','端口','integer');add('systems','credential_reference','受控凭据入口');
 opts('systems','record_kind',['服务器','服务','数据库','网络设备','空闲IP','其他']);
 req('systems','record_kind','service_name');
 for(const k of ['secret','remote_password'])edit('systems',k,{sensitive:true,note:'原业务信息保留；App默认不读取/缓存/导出该列，推荐填写受控凭据入口。云文件可编辑者仍可能直接访问，前端遮罩不是权限隔离'});
 note('systems','instance_key','多个端点可指向同一实例；不能按端点行数统计服务器/数据库数量');
 // Preserve domain-specific business fields, remove competing status/name masters.
 ren('site_records',[['hardware_f01','category','大类'],['hardware_f02','item','分项'],['hardware_f03','contractor','施工人'],['hardware_f04','hik_owner','HIK负责人'],['hardware_f05','period','实施周期说明'],['hardware_f06','progress_note','现场进度说明'],['mechanical_f02','area','区域号'],['mechanical_f03','station','工作站'],['mechanical_f04','stu','STU'],['mechanical_f05','allocation_status','分配状态']]);
 for(const k of ['scope_span','pair_index','original_section'])archive('site_records',k,'原表布局追溯；现场业务位置字段保留');
 req('site_records','record_kind','item');note('site_records','progress_note','现场说明不作为第二套任务百分比；任务进度显示05/06');
 edit('site_records','item',{required:false,required_when:{eq:['record_kind','施工位置']}});
 ren('upgrades',[['f01','sequence','序号'],['f02','date','升级时间'],['f03','kind','类别'],['f04','package','升级包'],['f05','content','升级内容'],['f06','publisher','出包人'],['f07','performer','执行升级人']]);
 req('upgrades','date','kind','content','performer');add('upgrades','system_id','系统配置ID','text',null,'select');
 ren('tests',[['f01','sequence','序号'],['f02','category','分类'],['f03','content','测试内容'],['f04','planned_date','计划测试日期'],['f05','last_run_date','最近测试日期'],['f06','last_result','最近测试结果'],['f07','last_performer','最近测试执行人']]);
 for(const k of ['test_total','test_grain'])remove('tests',k,'tasks.quantity_source','15每行固定为一条独立用例；旧批次数量转05手工数量任务，逐项模式不得静默丢弃批次数量','粒度迁移');
 remove('tests','issue_name','links.target_name','一条用例可关联多个问题，统一08关联');remove('tests','issue_id','links.target_id','多个问题统一08关联');
 add('tests','device_id','关联设备ID','text',null,'select');add('tests','active','是否有效','text',['是','否']);
 req('tests','task_id','content','category','active');
 for(const k of ['last_run_date','last_result','last_performer','completion_state','first_confirmed_date','test_last_run'])derived('tests',k,'从06执行/完成确认/撤销确认计算；复测不重复计量');
 opts('tests','last_result',['通过','失败','受阻','未判定']);
 ren('requests',[['requests_f01','sequence','序号'],['requests_f02','urgency','紧急程度'],['requests_f03','status','状态'],['requests_f04','raised_at','提出时间'],['requests_f05','category','分类'],['requests_f06','owner','负责人'],['requests_f07','product_contact','产研对接人'],['requests_f08','name','需求或事项名称'],['requests_f09','detail','需求细节和进展'],['requests_f10','is_new','是否为新需求'],['requests_f11','change_submitted','是否已提变更单'],['requests_f12','customer_confirmed','是否已邮件客户最终确认'],['requests_f13','package_ready','是否已出包'],['requests_f14','package_date','出包时间'],['requests_f15','custom_order','对应定制单编号'],['requests_f16','tested_test_env','是否已测试（测试环境）'],['requests_f17','tested_prod_env','是否已测试（生产环境）'],['requests_f18','customer_feedback','客户意见与优化进展'],['improvements_f04','suggestion','改善建议'],['improvements_f05','solution','改善后方案'],['improvements_f06','proposer','提出人']]);
 remove('requests','improvements_f02','requests.name','统一需求/事项名称');remove('requests','improvements_f03','requests.status','统一当前状态，迁移按来源值保留并人工映射');req('requests','record_kind','name','status');
 ren('risks',[['risks_f01','sequence','序号'],['risks_f02','module','模块'],['risks_f03','name','风险事项'],['risks_f04','level','风险等级'],['risks_f05','description','风险说明'],['risks_f06','response','应对措施'],['risks_f07','identified_date','识别日期'],['risks_f08','resolved_date','解决日期'],['risks_f09','status','处理状态'],['risks_f10','owner','责任人']]);
 remove('risks','key_risks_f02','risks.description','重点风险的风险点统一风险说明');remove('risks','key_risks_f03','risks.response','对策统一应对措施');remove('risks','key_risks_f04','risks.status','是否完成映射为处理状态；歧义保留到25');remove('risks','record_kind','risks.focus','是否重点跟进已表达区别');req('risks','name','description','level','status');
 ren('documents',[['project_docs_f01','sequence','序号'],['project_docs_f03','provider','提供人'],['project_docs_f05','version_date','版本日期'],['handover_f01','check_mark','原勾选标记'],['handover_f02','category','资料分类'],['handover_f04','translation','翻译要求/译文名称'],['handover_f05','available','是否已有资料'],['handover_f06','status','进展'],['handover_f07','owner','负责人'],['handover_f08','filename','文件名称']]);
 for(const k of ['project_docs_f02','handover_f03'])remove('documents',k,'documents.name','信息名称/资料名称统一附件名称，差异原文保留25');
 for(const k of ['project_docs_f04','file_link'])remove('documents',k,'documents.link','链接统一；多个不同链接拆独立资料行并关联');
 for(const k of ['source_anchor','source_part'])archive('documents',k,'原图片/部件仍保留在原文件及来源追溯，不声称已自动提取所有附件');
 req('documents','record_kind','name');note('documents','link','未提供资料允许先登记名称与进展；附件链接不可访问时显示缺失，不伪造已交付');
 ren('training',[['f01','sequence','序号'],['f02','content','培训内容'],['f03','trainer','培训人（HIK）'],['f04','audience','培训对象'],['f05','participants','参与人名单'],['f06','date','培训时间'],['f07','register_link','登记表链接']]);req('training','content','trainer','date');
 ren('staffing',[['f01','sequence','序号'],['f02','work','施工内容'],['f03','person','姓名'],['f04','position','施工岗位'],['f05','arrival','进场日期'],['f06','departure','离开日期'],['f07','duration','总时长说明']]);req('staffing','work','person','arrival');note('staffing','position','本次施工安排的岗位，可与公司职务不同；不作为App权限角色');
 for(const k of ['raw_period','raw_value','quantity','time_status'])archive('attendance',k,'历史人数组/日期刻度核对后才能转为每日出勤，避免与实际出勤重复');
 remove('attendance','report_date','attendance.date','统一出勤日期');
 opts('attendance','record_kind',['人员组人数','个人出勤']);req('attendance','record_kind','name','date');
 note('attendance','actual','个人出勤只能0或1；人员组为非负整数，同一看板选择一种粒度，不能相加');
 archive('resource_week','weekday','星期按日期显示');archive('resource_week','week','周标识按项目日历日期生成');
 remove('resource_week','notes','resource_week.remark','合并备注');req('resource_week','date','demand');note('resource_week','demand','当日需求人数；周页汇总展示，不与21实际出勤相加');
 // Numeric history has one canonical payload; display columns are generated from it.
 for(const k of ['tasks_completed_today','early_completed_today','issues_new','issues_closed','issues_overdue','affected_tasks','affected_milestones'])derived('reports',k,'由不可变指标快照展开，不能手工分别维护');
 for(const f of table('reports').fields)if(f.key!=='summary'){f.edit_policy='system';f.system=true;}
 rename('reports','snapshot_json','snapshot_json','日报数字快照JSON');note('reports','snapshot_json','project.metrics.v2，最多8000 UTF-16字符，只含有界数字及短口径；不复制对象明细');
 add('reports','supersedes_id','上版日报ID','text',null,'system');add('reports','correction_reason','修订原因');
 ren('daily_records',[['implementation_daily_f01','date','日期'],['implementation_daily_f03','work_note','每日实施记录'],['implementation_daily_f04','remark','备注'],['implementation_daily_f05','pm','项目负责人'],['implementation_daily_f06','engineers','项目实施人员'],['daily_work_f01','category','类别'],['daily_work_f02','sequence','序号'],['daily_work_f03','today_plan','今日计划'],['daily_work_f04','today_actual','今日实绩'],['daily_work_f05','evaluation','评价'],['daily_work_f06','next_plan','次日计划'],['daily_coordination_f02','coordination','协调事项'],['daily_coordination_f06','owner','责任人']]);
 remove('daily_records','report_date','daily_records.date','统一业务日期');remove('daily_records','notes','daily_records.remark','合并备注');archive('daily_records','weekday','星期由日期显示');req('daily_records','record_kind','date');
 // One sparse ledger retains original fields/headers/positions without widening every live table.
 for(const f of [...table('report_history').fields])if(![table('report_history').id_key,'updated_at','updated_by','revision'].includes(f.key))archive('report_history',f.key,'原历史统计连同原字段名和值保存在来源JSON，不参与当前进度');
 table('report_history').sheet='25历史导入与追溯';table('report_history').purpose='导入原字段、来源位置及历史统计；待核对数据不参与当前看板。';
 for(const [k,l]of [['source_file','来源文件'],['source_sheet','来源子表'],['source_location','原记录位置'],['source_values','原字段与值JSON'],['target_type','当前对象类型'],['target_id','当前对象ID'],['mapping_status','映射状态'],['note','核对说明']])add('report_history',k,l,'text',null,'system');
 req('calendar','date','is_workday');
 for(const t of ['baselines','journal'])for(const f of table(t).fields){f.system=true;f.edit_policy='system';}
 for(const t of ['baselines','journal','custom_fields'])opts(t,'entity_type',s.tables.filter(x=>!['journal','baselines','report_history'].includes(x.key)).map(x=>x.key));
 remove('journal','record_id','journal.journal_id','日志只保留唯一日志行ID，操作ID负责跨行分组');
 rename('baselines','snapshot_json','snapshot_json','计划对象快照JSON');note('baselines','snapshot_json','按对象保存选定计划版本；版本摘要完整核对后可用；用于基线对比，不含每日业务数据');
 for(const k of ['label','value_type','unit'])derived('custom_fields',k,'由SYS字段定义键取值，不能与定义表独立编辑');req('custom_fields','entity_type','entity_id','field_key','value');
 ren('instructions',[['f01','sequence','序号'],['f02','name','信息目录或事项'],['f03','requirement','填写要求'],['f04','owner','责任人'],['f05','reviewer','原表审核确认人（参考）']]);
 req('instructions','name','requirement');note('instructions','reviewer','原表信息保留，不构成普通动作完成的审批门槛');
 // Every current row has the operation that last touched it, for cross-table pending-state detection.
 for(const t of s.tables){
   if(!t.fields.some(f=>f.key==='operation_id'))add(t.key,'operation_id','最近保存操作ID','text',null,'system','写入该行的操作引用；不能当作服务端事务锁');
   for(const f of t.fields){
     if(f.key==='sequence'){f.system=true;f.edit_policy='derived';f.note='App按当前列表显示序号；稳定关联使用记录ID，不要求人员维护序号';}
     if(t.key==='documents'&&f.key==='check_mark'){f.system=true;f.edit_policy='system';f.note='仅迁移时保留原勾选信息供核对；当前资料进度在进展/是否已有资料字段维护';}
     if(f.key===t.id_key){f.system=true;f.edit_policy='system';f.note='App生成稳定唯一ID；新建表单不要求人员填写';}
     if(['updated_at','updated_by','revision'].includes(f.key)){f.system=true;f.edit_policy='system';}
     if(f.key.endsWith('_name')&&['task_name','device_name'].includes(f.key))derived(t.key,f.key,'由关联ID显示；缺失关联时只作为导入待核对的名称');
   }
 }
 // Foreign keys are selected through named pickers. No hand-written opaque IDs in normal forms.
 const refs={project:{pm_id:'members'},devices:{scope_id:'scopes',delivery_id:'deliveries'},tasks:{parent_id:'tasks',owner_id:'members',scope_id:'scopes'},quantities:{task_id:'tasks',performed_by:'members',test_case_id:'tests',reverses_id:'quantities',issue_id:'issues'},issues:{proposer_id:'members',owner_id:'members',reported_by:'members'},milestones:{owner_id:'members',scope_id:'scopes'},deliveries:{material_id:'materials',scope_id:'scopes'},tests:{task_id:'tasks',device_id:'devices'},upgrades:{device_id:'devices',system_id:'systems',task_id:'tasks'}};
 for(const t of s.tables)for(const f of t.fields){let target=refs[t.key]?.[f.key];if(!target&&f.key==='task_id'&&t.key!=='tasks')target='tasks';if(!target&&f.key==='device_id'&&t.key!=='devices')target='devices';if(!target&&f.key==='report_id'&&t.key!=='reports')target='reports';if(!target&&f.key==='staffing_id')target='staffing';if(target){f.reference=target;if(f.edit_policy==='system'&&!['reported_by'].includes(f.key))f.edit_policy='select';}}
 // Business-friendly ordering; technical history never separates a title from its description.
 const first={members:['name','role','organization','email','phone','department','position','other_contact','active','notes'],scopes:['name','kind','device_kind','device_model','planned_quantity','unit','navigation','work_area','batch_name','notes'],devices:['kind','nameplate','vehicle_no','equipment_no','sn','material_code','mac','software_identifier','factory_version','current_version','mobility','installed_location','implementation_batch','arrival_date','notes'],tasks:['wbs','name','parent_name','node_type','applicability','owner_name','planned_start','planned_finish','actual_start','actual_finish','status','measure','planned_quantity','unit','quantity_source','quantity_precision','forecast_finish','detail'],quantities:['record_kind','task_name','business_date','execution_kind','quantity','unit','test_result','attempt','performer_name','reason','notes'],issues:['sequence','title','description','issue_type','severity','status','proposer_name','owner_name','occurred_at','discovered_at','discovery_party','resolution','resolved_at','closed_at'],systems:['record_kind','service_name','instance_key','endpoint_name','ip','subnet','gateway','vlan','port','url','account','credential_reference','connection_notes','notes'],materials:['record_kind','name','material_code','model','kind','module','unit','contract_quantity','ordered_quantity','supplement_quantity']};
 Object.assign(first,{deliveries:['name','material_code','batch','unit','planned_quantity','received_quantity','usable_quantity','planned_date','actual_date','shipment_no','receiver_name','shipment_method','shipment_time','notes'],requests:['record_kind','name','detail','status','urgency','category','raised_at','owner','product_contact'],documents:['record_kind','name','filename','link','category','provider','version_date','status','available','owner'],reports:['report_date','report_revision','cutoff_at','archive_status','tasks_completed_today','early_completed_today','issues_new','issues_closed','issues_overdue','affected_tasks','affected_milestones','summary','correction_reason'],report_history:['source_file','source_sheet','source_location','target_type','target_id','mapping_status','note','source_values'],links:['relation','source_type','source_name','target_type','target_name','description','status','effective_date','released_date','release_basis']});
 for(const t of s.tables){const pref=first[t.key]||[];t.fields.sort((a,b)=>{const rank=f=>pref.includes(f.key)?pref.indexOf(f.key):(f.edit_policy==='user'?100:f.edit_policy==='derived'?200:f.edit_policy==='select'?300:400);return rank(a)-rank(b);});
   for(const f of t.fields)f.system=['system','derived'].includes(f.edit_policy);
   t.minimum_required=t.fields.filter(f=>f.required).map(f=>f.key);t.form_fields=t.fields.filter(f=>f.edit_policy==='user'||f.edit_policy==='select').map(f=>f.key);
   t.storage_required=[t.id_key,'revision','updated_at','updated_by','operation_id'];
 }
 s.mapping=[...mappings.values()];s.system_presets='SYS选项 推荐配置项目';s.identity={provider:'hikvision-cloud-docs',accountId:'string',uid:'原样保留，仅辅助匹配',match:'provider + accountId；姓名不能作为自动绑定依据',roles:'项目成员角色独立于登录身份与云文件权限',bootstrap:'用户首次创建项目时明确成为初始PM，并验证文件可编辑；不允许未知访问者自动接管已有项目'};
 s.record_profiles={
   scopes:{设备范围:['name','device_kind','device_model','planned_quantity','unit','navigation','notes'],业务范围:['name','work_area','notes'],实施批次:['name','batch_name','work_area','notes']},
   quantities:{日计划:['task_id','business_date','quantity','unit','notes'],实际执行:['task_id','business_date','execution_kind','quantity','unit','test_case_id','attempt','test_result','performed_by','reverses_id','reason','issue_id','notes']},
   systems:{default:['record_kind','service_name','instance_key','endpoint_name','ip','subnet','gateway','vlan','port','url','credential_reference','connection_notes','device_id','task_id','notes'],restricted:['account','secret','remote_id','remote_password']},
   materials:{合同物料:['name','material_code','model','kind','module','unit','contract_quantity','ordered_quantity','task_id','notes'],补充物料:['name','material_code','model','unit','supplement_quantity','status','contact_name','expected_departure','carrier','task_id','notes']}
 };
 s.custom_definition_columns=['字段键','显示名称','对象类型','适用设备型号','适用范围ID','数据类型','单位','是否必填','选项集','默认建议','是否启用','定义版本'];
 s.pending_write_policy='先操作清单和基值指纹，再业务行operation_id，保存后独立读取复核，再确认操作状态。无原子锁；新增未确认行不计统计。涉及未完成操作的已有行，只有可核验前像才回退，否则显示数据待核对并禁止归档。';
 s.runtime_options='SYS是运行时权威；内置options仅初始化。固定语义字段不可任意新增，业务分类可新增、停用；旧记录停用值仍可显示，修改其他字段不强制替换。';
 s.option_extensible=['issues.issue_type','tasks.category','devices.kind','scopes.device_kind','scopes.navigation','tests.category','requests.category','systems.record_kind'];
 return s;
}
