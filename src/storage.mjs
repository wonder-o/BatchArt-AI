let database;
function openDatabase() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open('batchart-ai', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('tasks', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function transaction(mode, operation) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('tasks', mode);
    const request = operation(tx.objectStore('tasks'));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('本地存储事务中断'));
  });
}

export const getTasks = () => transaction('readonly', store => store.getAll());
export const saveTask = task => transaction('readwrite', store => store.put(task));
export const deleteTask = id => transaction('readwrite', store => store.delete(id));
