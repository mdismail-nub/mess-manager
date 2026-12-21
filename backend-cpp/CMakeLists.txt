cmake_minimum_required(VERSION 3.20)
project(mess_backend_cpp CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

include(FetchContent)

# Pinned dependencies (fetched at build time; no vendored headers in git).
FetchContent_Declare(cpp_httplib
  URL https://github.com/yhirose/cpp-httplib/archive/refs/tags/v0.18.3.tar.gz)
FetchContent_Declare(nlohmann_json
  URL https://github.com/nlohmann/json/archive/refs/tags/v3.11.3.tar.gz)
FetchContent_MakeAvailable(cpp_httplib nlohmann_json)

find_package(OpenSSL REQUIRED)
find_package(Threads REQUIRED)

# PostgreSQL (libpq) is used when DATABASE_URL is set. It is enabled
# automatically when libpq is available (the Docker image installs
# libpq-dev). Local builds without libpq headers still compile and run
# in JSON-file mode; set -DMESS_WITH_POSTGRES=OFF/ON to force.
option(MESS_WITH_POSTGRES "Build PostgreSQL (libpq) storage support" ON)
set(MESS_POSTGRES_ENABLED OFF)
if(MESS_WITH_POSTGRES)
  find_package(PostgreSQL QUIET)
  if(PostgreSQL_FOUND)
    set(MESS_POSTGRES_ENABLED ON)
  else()
    message(WARNING "libpq not found: building JSON-file storage only. "
                    "Install libpq-dev to enable PostgreSQL support.")
  endif()
endif()

add_executable(mess-backend src/main.cpp)
target_compile_definitions(mess-backend PRIVATE CPPHTTPLIB_OPENSSL_SUPPORT)
target_link_libraries(mess-backend PRIVATE
  httplib::httplib
  nlohmann_json::nlohmann_json
  OpenSSL::SSL
  OpenSSL::Crypto
  Threads::Threads)
if(MESS_POSTGRES_ENABLED)
  target_compile_definitions(mess-backend PRIVATE MESS_WITH_POSTGRES=1)
  target_link_libraries(mess-backend PRIVATE PostgreSQL::PostgreSQL)
endif()
target_compile_options(mess-backend PRIVATE -Wall -Wextra -Wno-unused-parameter)
