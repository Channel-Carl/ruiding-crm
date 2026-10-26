// Import parses the server-only manifest and rejects duplicate IDs or unknown permissions.
import { RELEASE_NOTES } from '../api/src/modules/system/release-notes.data';
console.log(`Release manifest validated: ${RELEASE_NOTES.length} release(s).`);
