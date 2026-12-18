import { useState } from 'react';

interface TestResponse {
  message: string;
  database: string;
}

function App() {
  const [data, setData] = useState<TestResponse | null>(null);
  const [error, setError] = useState('');

  async function testConnection() {
    try {
      setError('');

      const response = await fetch(
          'http://localhost:3000/v1/test'
      );

      if (!response.ok) {
        throw new Error('Request failed');
      }

      setData(await response.json());
    } catch {
      setError('Connection failed');
    }
  }

  return (
      <div>
        <h1>Online Shop</h1>

        <button onClick={testConnection}>
          Test connection
        </button>

        {data && (
            <div>
              <p>{data.message}</p>
              <p>Database: {data.database}</p>
            </div>
        )}

        {error && <p>{error}</p>}
      </div>
  );
}

export default App;