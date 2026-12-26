import {PGlite} from '@electric-sql/pglite';
import {connection} from '../src/db.mjs';
export const testDb=()=>{const p=new PGlite();return connection(p,fn=>p.transaction(tx=>fn(connection(tx))),()=>p.close());};
