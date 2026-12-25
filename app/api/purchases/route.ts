import { withPostgresSQLiteBridge } from '../../../lib/postgres-sqlite-bridge';
import { sessionMode } from '../../../lib/db';
import { NextResponse } from 'next/server';
import { db, Mode } from '../../../lib/db';
import { purchaseCalc, n } from '../../../lib/utils';

function dueDate(date:string, days:any){
  const d=Math.max(0,Math.floor(n(days)));
  if(!d) return '';
  const [y,m,day]=date.slice(0,10).split('-').map(Number);
  const x=new Date(Date.UTC(y,m-1,day+d));
  return `${x.getUTCFullYear()}-${String(x.getUTCMonth()+1).padStart(2,'0')}-${String(x.getUTCDate()).padStart(2,'0')}`;
}

function ensureParty(d:any,id:number){
  if(!id) throw Error('Party is required');
  const p=d.prepare('SELECT id,name,active FROM parties WHERE id=?').get(id) as any;
  if(!p) throw Error('Party not found');
  if(!p.active) throw Error('Selected party is inactive');
}

async function __bridge_POST(req:Request){
  try{
    const x=await req.json(); const d=db(sessionMode(req), Number(req.headers.get('x-aksh-company-id')||x.company_id||1));
    if(!String(x.purchase_date||'').trim()||n(x.net_weight)<=0||n(x.rate)<=0) throw Error('Purchase date, net weight and rate are required');
    if(!String(x.truck_number||'').trim()) throw Error('Truck number is required for new purchase/sample entries.');
    ensureParty(d,Number(x.party_id));
    const gstRate=Math.max(0,n(x.gst_rate));
    const gstTaxable=n(x.gst_taxable||0);
    const gstAmount=Math.round(gstTaxable*gstRate)/100;
    const discountAfterQuality=Number((d.prepare('SELECT discount_after_quality FROM company_settings WHERE id=1').get() as any)?.discount_after_quality??1); const c=purchaseCalc({...x,discount_after_quality:discountAfterQuality});
    const dueDays=Math.max(0,Math.floor(n(x.payment_due_days)));
    const dueDateValue=x.payment_due_date || dueDate(x.purchase_date,dueDays);
    const brokerPartyId=Number(x.broker_party_id||0); if(brokerPartyId){ensureParty(d,brokerPartyId);const bp=d.prepare('SELECT party_type FROM parties WHERE id=?').get(brokerPartyId) as any;if(bp?.party_type!=='BROKER')throw Error('Selected purchase broker must have Party Type BROKER');} const recvPartyId=Number(x.receivable_party_id||0); const godownId=Number(x.godown_id||0); if(godownId&&!d.prepare('SELECT id FROM godowns WHERE id=? AND active=1').get(godownId)) throw Error('Selected godown is unavailable.');
    if(recvPartyId) ensureParty(d,recvPartyId);
    const tx=d.transaction(()=>{
      const configuredStart=Number((d.prepare('SELECT purchase_bill_start_after FROM company_settings WHERE id=1').get() as any)?.purchase_bill_start_after||0);
      const currentMax=Number((d.prepare('SELECT COALESCE(MAX(bill_number),0) AS n FROM purchases').get() as any)?.n||0);
      const nextBill=Math.max(configuredStart,currentMax)+1;
      const sampleNo=String(x.sample_no||'').trim()||String(nextBill);
      const r=d.prepare(`INSERT INTO purchases(bill_number,sample_no,party_id,broker_party_id,purchase_date,goods_description,bags_qty,invoice_no,hsn,gst_type,gst_rate,gst_taxable,gst_amount,gross_weight,net_weight,rate,freight,unload_charge,moisture,discount_pct,driver_rokdi,other_charges,quality_deduct_per_mt,quality_deduct_rate_per_kg,gross_amount,discount_amount,quality_deduct_amount,total_deduction,net_payable,notes,payment_due_days,payment_due_date,godown_id,truck_number,discount_after_quality) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        nextBill,sampleNo,x.party_id,brokerPartyId||null,x.purchase_date,x.goods_description||'',n(x.bags_qty),x.invoice_no||'',x.hsn||'',x.gst_type||'NONE',gstRate,gstTaxable,gstAmount,n(x.gross_weight),n(x.net_weight),n(x.rate),n(x.freight),n(x.unload_charge),n(x.moisture),n(x.discount_pct),n(x.driver_rokdi),n(x.other_charges),n(x.quality_deduct_per_mt),n(x.quality_deduct_rate_per_kg),c.gross_amount,c.discount_amount,c.quality_deduct_amount,c.total_deduction,c.net_payable,x.notes||'',dueDays,dueDateValue,godownId||null,String(x.truck_number||'').trim(),discountAfterQuality
      );
      if(godownId){const batchNo=`B-${String(sampleNo).replace(/[^A-Za-z0-9-]/g,'').slice(0,20)}-${Number(r.lastInsertRowid)}`;d.prepare(`INSERT INTO inventory_lots(godown_id,purchase_id,batch_no,commodity,qty_in,qty_out,unit) VALUES(?,?,?,?,?,0,'KG')`).run(godownId,Number(r.lastInsertRowid),batchNo,String(x.goods_description||'Purchase').trim(),n(x.net_weight));}
      d.prepare(`INSERT INTO ledger(party_id,entry_date,entry_type,reference_id,reference_no,credit,narration) VALUES(?,?,?,?,?,?,?)`).run(x.party_id,x.purchase_date,'PURCHASE',r.lastInsertRowid,sampleNo,c.net_payable,'Purchase payable');
      if(recvPartyId){
        const rdDays=Math.max(0,Math.floor(n(x.receivable_due_days)));
        const rbd=/^\d{4}-\d{2}-\d{2}$/.test(String(x.receivable_bill_date||''))&&String(x.receivable_bill_date)>=String(x.purchase_date)?String(x.receivable_bill_date):x.purchase_date;
        const rd=x.receivable_due_date || dueDate(rbd,rdDays);
        const receivableAmount=n(c.net_payable)+n(c.discount_amount)+n(x.other_charges);
        d.prepare(`INSERT INTO financing_receivables(purchase_id,party_id,bill_no,bill_date,cost_amount,discount_amount,other_charges_profit,receivable_amount,due_days,due_date,notes) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(Number(r.lastInsertRowid),recvPartyId,x.invoice_no||x.sample_no,rbd,c.net_payable,c.discount_amount,n(x.other_charges),receivableAmount,rdDays,rd,x.receivable_notes||'');
      }
      return Number(r.lastInsertRowid);
    });
    const id=tx();
    return NextResponse.json({ok:true,id,calc:c,receivableAmount:recvPartyId?Number(c.net_payable)+Number(c.discount_amount)+Number(x.other_charges||0):0});
  }catch(e:any){const msg=String(e?.message||e);return NextResponse.json({error:msg.includes('UNIQUE constraint failed: purchases.sample_no')?'Sample number already exists. Enter a unique sample number or leave it blank to generate one automatically.':msg},{status:400});}
}

/**
 * v2.13.2 — update only the receivable side of a purchase: who owes you, in how many days.
 *
 * The receivable is its own record (financing_receivables), separate from the vendor payable the
 * payments settle, so changing it touches no payment, allocation, TDS or vendor-ledger entry. That
 * is why it is allowed after payments are allocated — by an ADMIN only. Amounts are never taken
 * from the request: they are derived from the stored purchase with the same formula as a normal
 * save. Once receipts are recorded against the receivable its party cannot change (the receipts
 * belong to that customer); the due days, due date and notes still can. Every change is audited.
 */
function receivableOnly(req:Request,d:any,p:any,x:any,paid:boolean){
  const role=String(req.headers.get('x-aksh-role')||''), who=String(req.headers.get('x-aksh-user')||'unknown');
  if(paid&&role!=='ADMIN') return NextResponse.json({error:'Payments are allocated to this purchase. Only an admin can update its receivable.'},{status:403});
  const before=d.prepare('SELECT * FROM financing_receivables WHERE purchase_id=?').get(p.id) as any;
  const partyId=Number(x.receivable_party_id||0);
  const days=Math.max(0,Math.floor(n(x.receivable_due_days)));
  if(x.receivable_due_date&&!/^\d{4}-\d{2}-\d{2}$/.test(String(x.receivable_due_date))) throw Error('Receivable due date is not a valid date.');
  // v2.14.2: the receivable's bill date (when you billed the party) may differ from the purchase
  // date and can be changed afterwards; the due date counts from it. It never predates the purchase.
  if(x.receivable_bill_date&&!/^\d{4}-\d{2}-\d{2}$/.test(String(x.receivable_bill_date))) throw Error('Receivable bill date is not a valid date.');
  const billDate=String(x.receivable_bill_date||before?.bill_date||p.purchase_date);
  if(billDate<String(p.purchase_date)) throw Error('The receivable bill date cannot be before the purchase date.');
  const due=String(x.receivable_due_date||'')||dueDate(billDate,days);
  if(due<billDate) throw Error('The receivable cannot fall due before its bill date.');
  const notes=String(x.receivable_notes??before?.notes??'').slice(0,500);
  const received=Number(before?.received_amount||0)>0;
  if(received&&partyId!==Number(before.party_id)) throw Error('Receipts are already recorded against this receivable, so its party cannot change. Reverse those receipts first; the due days, due date and notes can still be updated.');
  if(!partyId){
    if(!before) return NextResponse.json({ok:true,id:p.id,receivable:null,message:'No receivable to change.'});
    d.transaction(()=>{d.prepare('DELETE FROM financing_receivables WHERE id=?').run(before.id);audit(d,who,p.id,{sampleNo:p.sample_no,before,after:null,paid});})();
    return NextResponse.json({ok:true,id:p.id,receivable:null,message:`Receivable removed from ${p.sample_no}.`});
  }
  ensureParty(d,partyId);
  // Derived from the stored purchase, exactly as a full save derives it.
  const cost=n(p.net_payable), disc=n(p.discount_amount), other=n(p.other_charges);
  const values=[partyId,p.invoice_no||p.sample_no,billDate,cost,disc,other,cost+disc+other,days,due,notes];
  d.transaction(()=>{
    if(before) d.prepare('UPDATE financing_receivables SET party_id=?,bill_no=?,bill_date=?,cost_amount=?,discount_amount=?,other_charges_profit=?,receivable_amount=?,due_days=?,due_date=?,notes=? WHERE purchase_id=?').run(...values,p.id);
    else d.prepare('INSERT INTO financing_receivables(purchase_id,party_id,bill_no,bill_date,cost_amount,discount_amount,other_charges_profit,receivable_amount,due_days,due_date,notes) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(p.id,...values);
    audit(d,who,p.id,{sampleNo:p.sample_no,before:before?{party_id:before.party_id,bill_date:before.bill_date,due_days:before.due_days,due_date:before.due_date,notes:before.notes}:null,after:{party_id:partyId,bill_date:billDate,due_days:days,due_date:due,notes},paid});
  })();
  const after=d.prepare('SELECT r.*,x.name party_name FROM financing_receivables r JOIN parties x ON x.id=r.party_id WHERE r.purchase_id=?').get(p.id) as any;
  return NextResponse.json({ok:true,id:p.id,receivable:after,message:`Receivable for ${p.sample_no} updated: ${after.party_name}, due ${after.due_date}.`});
}
function audit(d:any,who:string,id:number,details:any){try{d.prepare('INSERT INTO audit_logs(username,action,entity,entity_id,details) VALUES(?,?,?,?,?)').run(who,'UPDATE','PURCHASE_RECEIVABLE',id,JSON.stringify(details))}catch{}}

async function __bridge_PUT(req:Request){
  try{
    const x=await req.json(); const d=db(sessionMode(req), Number(req.headers.get('x-aksh-company-id')||x.company_id||1)); const id=Number(x.id);
    const p=d.prepare('SELECT * FROM purchases WHERE id=?').get(id) as any;
    if(!p) throw Error('Purchase not found');
    if(String(p.status||'').toUpperCase()==='REVERSED') throw Error('Reversed purchase/sample entries cannot be edited.');
    const alloc=d.prepare('SELECT COUNT(*) c FROM payment_allocations WHERE purchase_id=?').get(id) as any;
    if(x.receivable_only===true) return receivableOnly(req,d,p,x,Number(alloc?.c||0)>0);
    if(Number(alloc?.c||0)>0) throw Error('This purchase has payments allocated. Reverse/correct the payment first before editing. An admin can still update the receivable (party, days, due date).');
    const existingReceivable=d.prepare('SELECT * FROM financing_receivables WHERE purchase_id=?').get(id) as any;
    if(existingReceivable && Number(existingReceivable.received_amount||0)>0) throw Error('This purchase has a receivable with receipts recorded. Editing is blocked to protect receipt, TDS and bank history. Reverse/correct the receipt through a controlled process first.');
    if(!String(x.sample_no||'').trim()||!String(x.purchase_date||'').trim()||n(x.net_weight)<=0||n(x.rate)<=0) throw Error('Sample number, purchase date, net weight and rate are required when editing.');
    ensureParty(d,Number(x.party_id));
    const discountAfterQuality=Number((d.prepare('SELECT discount_after_quality FROM company_settings WHERE id=1').get() as any)?.discount_after_quality??1); const c=purchaseCalc({...x,discount_after_quality:discountAfterQuality});
    const dueDays=Math.max(0,Math.floor(n(x.payment_due_days))); const dueDateValue=x.payment_due_date || dueDate(x.purchase_date,dueDays);
    const brokerPartyId=Number(x.broker_party_id||0); if(brokerPartyId){ensureParty(d,brokerPartyId);const bp=d.prepare('SELECT party_type FROM parties WHERE id=?').get(brokerPartyId) as any;if(bp?.party_type!=='BROKER')throw Error('Selected purchase broker must have Party Type BROKER');} const recvPartyId=Number(x.receivable_party_id||0); const godownId=Number(x.godown_id||0); if(godownId&&!d.prepare('SELECT id FROM godowns WHERE id=? AND active=1').get(godownId)) throw Error('Selected godown is unavailable.'); if(recvPartyId) ensureParty(d,recvPartyId);
    d.transaction(()=>{
      d.prepare(`UPDATE purchases SET sample_no=?,party_id=?,broker_party_id=?,purchase_date=?,goods_description=?,bags_qty=?,invoice_no=?,hsn=?,gst_type=?,gst_rate=?,gst_taxable=?,gst_amount=?,gross_weight=?,net_weight=?,rate=?,freight=?,unload_charge=?,moisture=?,discount_pct=?,driver_rokdi=?,other_charges=?,quality_deduct_per_mt=?,quality_deduct_rate_per_kg=?,gross_amount=?,discount_amount=?,quality_deduct_amount=?,total_deduction=?,net_payable=?,notes=?,payment_due_days=?,payment_due_date=?,godown_id=?,truck_number=?,discount_after_quality=? WHERE id=?`).run(x.sample_no,x.party_id,brokerPartyId||null,x.purchase_date,x.goods_description||'',n(x.bags_qty),x.invoice_no||'',x.hsn||'',x.gst_type||'NONE',n(x.gst_rate),n(x.gst_taxable),Math.round(n(x.gst_taxable)*n(x.gst_rate))/100,n(x.gross_weight),n(x.net_weight),n(x.rate),n(x.freight),n(x.unload_charge),n(x.moisture),n(x.discount_pct),n(x.driver_rokdi),n(x.other_charges),n(x.quality_deduct_per_mt),n(x.quality_deduct_rate_per_kg),c.gross_amount,c.discount_amount,c.quality_deduct_amount,c.total_deduction,c.net_payable,x.notes||'',dueDays,dueDateValue,godownId||null,String(x.truck_number??p.truck_number??'').trim(),discountAfterQuality,id);
      d.prepare("DELETE FROM ledger WHERE entry_type='PURCHASE' AND reference_id=?").run(id);
      d.prepare(`INSERT INTO ledger(party_id,entry_date,entry_type,reference_id,reference_no,credit,narration) VALUES(?,?,?,?,?,?,?)`).run(x.party_id,x.purchase_date,'PURCHASE',id,x.sample_no,c.net_payable,'Purchase payable');
      if(recvPartyId){const rdDays=Math.max(0,Math.floor(n(x.receivable_due_days)));const rbd=/^\d{4}-\d{2}-\d{2}$/.test(String(x.receivable_bill_date||''))&&String(x.receivable_bill_date)>=String(x.purchase_date)?String(x.receivable_bill_date):x.purchase_date;const rd=x.receivable_due_date||dueDate(rbd,rdDays);const values=[recvPartyId,x.invoice_no||x.sample_no,rbd,c.net_payable,c.discount_amount,n(x.other_charges),n(c.net_payable)+n(c.discount_amount)+n(x.other_charges),rdDays,rd,x.receivable_notes||'',id];if(existingReceivable){d.prepare('UPDATE financing_receivables SET party_id=?,bill_no=?,bill_date=?,cost_amount=?,discount_amount=?,other_charges_profit=?,receivable_amount=?,due_days=?,due_date=?,notes=? WHERE purchase_id=?').run(...values);}else{d.prepare(`INSERT INTO financing_receivables(purchase_id,party_id,bill_no,bill_date,cost_amount,discount_amount,other_charges_profit,receivable_amount,due_days,due_date,notes) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id,...values.slice(0,10));}}else if(existingReceivable){d.prepare('DELETE FROM financing_receivables WHERE id=?').run(existingReceivable.id);}
    })();
    return NextResponse.json({ok:true,calc:c});
  }catch(e:any){const msg=String(e?.message||e);return NextResponse.json({error:msg.includes('UNIQUE constraint failed: purchases.sample_no')?'Sample number already exists. Enter a unique sample number or leave it blank to generate one automatically.':msg},{status:400});}
}

export const runtime = 'nodejs';

const __wrapped_POST = withPostgresSQLiteBridge(__bridge_POST);
export async function POST(req: Request) { return __wrapped_POST(req); }

const __wrapped_PUT = withPostgresSQLiteBridge(__bridge_PUT);
export async function PUT(req: Request) { return __wrapped_PUT(req); }
