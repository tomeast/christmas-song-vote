export const DEMO_SONGS = [
  { id: "demo-1", uri: "demo:1", name: "All I Want for Christmas Is You", artists: "Mariah Carey", album: "Merry Christmas", image: "", durationMs: 241000 },
  { id: "demo-2", uri: "demo:2", name: "Last Christmas", artists: "Wham!", album: "Music from the Edge of Heaven", image: "", durationMs: 262000 },
  { id: "demo-3", uri: "demo:3", name: "Rockin' Around the Christmas Tree", artists: "Brenda Lee", album: "Merry Christmas from Brenda Lee", image: "", durationMs: 126000 },
  { id: "demo-4", uri: "demo:4", name: "Jingle Bell Rock", artists: "Bobby Helms", album: "Jingle Bell Rock", image: "", durationMs: 132000 },
  { id: "demo-5", uri: "demo:5", name: "Feliz Navidad", artists: "José Feliciano", album: "Feliz Navidad", image: "", durationMs: 182000 },
  { id: "demo-6", uri: "demo:6", name: "It's the Most Wonderful Time of the Year", artists: "Andy Williams", album: "The Andy Williams Christmas Album", image: "", durationMs: 151000 },
  { id: "demo-7", uri: "demo:7", name: "Santa Tell Me", artists: "Ariana Grande", album: "Santa Tell Me", image: "", durationMs: 204000 },
  { id: "demo-8", uri: "demo:8", name: "Wonderful Christmastime", artists: "Paul McCartney", album: "Wonderful Christmastime", image: "", durationMs: 227000 },
  { id: "demo-9", uri: "demo:9", name: "Happy Xmas (War Is Over)", artists: "John Lennon", album: "Happy Xmas (War Is Over)", image: "", durationMs: 212000 },
  { id: "demo-10", uri: "demo:10", name: "Christmas (Baby Please Come Home)", artists: "Darlene Love", album: "A Christmas Gift for You", image: "", durationMs: 166000 },
  { id: "demo-11", uri: "demo:11", name: "Let It Snow! Let It Snow! Let It Snow!", artists: "Dean Martin", album: "A Winter Romance", image: "", durationMs: 117000 },
  { id: "demo-12", uri: "demo:12", name: "The Christmas Song", artists: "Nat King Cole", album: "The Christmas Song", image: "", durationMs: 191000 },
  { id: "demo-13", uri: "demo:13", name: "Sleigh Ride", artists: "The Ronettes", album: "A Christmas Gift for You", image: "", durationMs: 181000 },
  { id: "demo-14", uri: "demo:14", name: "Blue Christmas", artists: "Elvis Presley", album: "Elvis' Christmas Album", image: "", durationMs: 127000 },
  { id: "demo-15", uri: "demo:15", name: "Holly Jolly Christmas", artists: "Burl Ives", album: "Have a Holly Jolly Christmas", image: "", durationMs: 134000 },
  { id: "demo-16", uri: "demo:16", name: "Do They Know It's Christmas?", artists: "Band Aid", album: "Do They Know It's Christmas?", image: "", durationMs: 230000 },
  { id: "demo-17", uri: "demo:17", name: "Underneath the Tree", artists: "Kelly Clarkson", album: "Wrapped in Red", image: "", durationMs: 229000 },
  { id: "demo-18", uri: "demo:18", name: "Mistletoe", artists: "Justin Bieber", album: "Under the Mistletoe", image: "", durationMs: 182000 },
  { id: "demo-19", uri: "demo:19", name: "Snowman", artists: "Sia", album: "Everyday Is Christmas", image: "", durationMs: 166000 },
  { id: "demo-20", uri: "demo:20", name: "Like It's Christmas", artists: "Jonas Brothers", album: "The Family Business", image: "", durationMs: 189000 },
  { id: "demo-21", uri: "demo:21", name: "Carol of the Bells", artists: "John Williams", album: "Home Alone", image: "", durationMs: 86000 },
  { id: "demo-22", uri: "demo:22", name: "White Christmas", artists: "Bing Crosby", album: "White Christmas", image: "", durationMs: 182000 },
  { id: "demo-23", uri: "demo:23", name: "Rudolph the Red-Nosed Reindeer", artists: "Gene Autry", album: "Rudolph the Red-Nosed Reindeer", image: "", durationMs: 186000 },
  { id: "demo-24", uri: "demo:24", name: "Have Yourself a Merry Little Christmas", artists: "Frank Sinatra", album: "A Jolly Christmas from Frank Sinatra", image: "", durationMs: 215000 },
];

export function shuffleSongs(songs) {
  const copy = songs.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
