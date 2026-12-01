import { withPostgresSQLiteBridge } from '../../../lib/postgres-sqlite-bridge';
import { tracksBank, recordAccount, balanceAllows, fillAccounts } from '../../../lib/bank-tracking';
import { sessionMode } from '../../../lib/db';
import {NextResponse} from 'next/server';
import {db,Mode} from '../../../lib/db';
import {n} from '../../../lib/utils';
async function __bridge_POST(req:Request){try{const x=await req.json();const d=db(sessionMode(req),Number(req.headers.get('x-aksh-company-id')||x.company_id||1));fillAccounts(d,x,['account_id']);const amount=Math.round(n(x.amount));if(amount<=0)throw Error('Receipt amount must be greater than zero');if(!x.receipt_date||!x.account_id)throw Error('Receipt date and receiving account are required');const acc=d.prepare('SELECT * FROM company_accounts WHERE id=? AND active=1').get(Number(x.account_id)) as any;if(!acc)throw Error('Receiving account not found or inactive');const no=String(x.receipt_no||'').trim()||`REC-${String(x.receipt_date).replaceAll('-','')}-${String((d.prepare('SELECT COUNT(*) c FROM money_in WHERE receipt_date=?').get(x.receipt_date) as any).c+1).padStart(4,'0')}`;const tx=d.transaction(()=>{const r=d.prepare(`INSERT INTO money_in(receipt_no,receipt_date,account_id,amount,receipt_type,party_id,reference_no,narration) VALUES(?,?,?,?,?,?,?,?)`).run(no,x.receipt_date,Number(x.account_id),amount,x.receipt_type||'OTHER_RECEIPT',x.party_id?Number(x.party_id):null,x.reference_no||'',x.narration||'');d.prepare(`INSERT INTO account_transactions(account_id,transaction_date,transaction_type,amount,reference_type,reference_id,reference_no,narration) VALUES(?,?,?,?,?,?,?,?)`).run(Number(x.account_id),x.receipt_date,'CREDIT',amount,'MONEY_IN',r.lastInsertRowid,no,x.narration||x.receipt_type||'General receipt');if(x.party_id)d.prepare(`INSERT INTO ledger(party_id,entry_date,entry_type,reference_id,reference_no,debit,narration) VALUES(?,?,?,?,?,?,?)`).run(Number(x.party_id),x.receipt_date,'RECEIPT',r.lastInsertRowid,no,amount,x.narration||'Money received');return Number(r.lastInsertRowid)});const id=tx();return NextResponse.json({ok:true,id,receiptNo:no});}catch(e:any){return NextResponse.json({error:e.message},{status:400})}}

export const runtime = 'nodejs';

const __wrapped_POST = withPostgresSQLiteBridge(__bridge_POST);
export async function POST(req: Request) { return __wrapped_POST(req); }
