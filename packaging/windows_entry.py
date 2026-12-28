"""Windows packaged entrypoint: starts server and opens browser by default."""
import server


if __name__ == "__main__":
    server.main(default_open_browser=True)
