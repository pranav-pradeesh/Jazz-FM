import { Station } from './queueLogic';

export function createInitialStations(_now: number = Date.now()): Station[] {
  return [
    {
      id: 'jazz-fm',
      name: 'Jazz FM',
      frequency: '',
      city: '',
      showName: 'Live Request Studio',
      djName: 'Jazz FM Studio',
      genre: 'Jazz',
      accentHex: '#F5DF00',
      logoUrl: '/assets/aistudio/image_9d171148.png',
      requestsOpen: true,
      votingEnabled: false,
      autoApproveVotes: 5,
      listenerCount: 0,
      nowPlaying: null,
      queue: [],
      history: [],
      crate: [],
    },
  ];
}
